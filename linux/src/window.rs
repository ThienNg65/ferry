use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::time::{Duration, Instant};

use gtk4::glib;
use gtk4::prelude::*;
use webkit6::prelude::*;
use webkit6::{
    NavigationPolicyDecision, PolicyDecisionType, UserContentManager, WebContext, WebView,
    WebProcessTerminationReason,
};

use crate::bridge::{is_trusted_app_origin, open_external_https, Bridge};
use crate::drop::attach_drop_target;
use crate::scheme::register_ferry_scheme;
use crate::sidecar::{data_dir, load_or_create_master_key, ResourcePaths, Sidecar};
use crate::watchdog::{self, ReloadGuard};

const CLOSE_FALLBACK_TIMEOUT: Duration = Duration::from_secs(3);

const RECOVERY_HTML: &str = r#"<!doctype html>
<html>
<head><meta charset="utf-8"><title>Ferry Recovery</title>
<style>
  body { font-family: system-ui, sans-serif; background: #14161a; color: #e6e8ec; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
  main { max-width: 420px; text-align: center; padding: 24px; }
  p { color: #a0a7b4; line-height: 1.5; }
  button { margin-top: 16px; padding: 8px 18px; border-radius: 6px; border: none; background: #3b82f6; color: #fff; font-size: 14px; cursor: pointer; }
</style></head>
<body><main>
  <h2>Ferry needs to reload</h2>
  <p>The Ferry interface process exited repeatedly.</p>
  <button onclick="location.href='ferry://app/index.html'">Reload Ferry</button>
</main></body>
</html>"#;

type PendingDirectEndpoint = (serde_json::Value, String);

thread_local! {
    static RELOAD_GUARD: RefCell<ReloadGuard> = const { RefCell::new(ReloadGuard::new()) };
    static ACTIVE_BRIDGE: RefCell<Option<Rc<Bridge>>> = const { RefCell::new(None) };
    static PENDING_DIRECT_ENDPOINT: RefCell<Option<PendingDirectEndpoint>> = const { RefCell::new(None) };
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CloseState {
    Open,
    WaitingForRenderer,
    ForceClosing,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CloseAction {
    EmitWindowClose,
    Wait,
    Proceed,
}

struct CloseGuard {
    state: CloseState,
}

impl CloseGuard {
    fn new() -> Self {
        Self {
            state: CloseState::Open,
        }
    }

    fn on_close_request(&mut self, has_active_bridge: bool, bridge_closing: bool) -> CloseAction {
        if bridge_closing || !has_active_bridge || self.state == CloseState::ForceClosing {
            self.state = CloseState::ForceClosing;
            return CloseAction::Proceed;
        }
        if self.state == CloseState::Open {
            self.state = CloseState::WaitingForRenderer;
            return CloseAction::EmitWindowClose;
        }
        CloseAction::Wait
    }

    fn begin_force_close(&mut self) -> bool {
        if self.state == CloseState::WaitingForRenderer {
            self.state = CloseState::ForceClosing;
            return true;
        }
        false
    }
}

fn is_direct_endpoint_event(object: &serde_json::Value) -> bool {
    object.get("event").and_then(serde_json::Value::as_str) == Some("sidecar:directEndpoint")
}

fn buffer_pre_attach_sidecar_event(
    pending: &mut Option<PendingDirectEndpoint>,
    object: serde_json::Value,
    raw: String,
) {
    if is_direct_endpoint_event(&object) {
        *pending = Some((object, raw));
    }
}

fn take_pending_direct_endpoint(
    pending: &mut Option<PendingDirectEndpoint>,
    sidecar_running: bool,
) -> Option<PendingDirectEndpoint> {
    pending.take().filter(|_| sidecar_running)
}

fn clear_pending_direct_endpoint(pending: &mut Option<PendingDirectEndpoint>) {
    *pending = None;
}

fn maximized_change_event(
    is_maximized: bool,
    is_fullscreen: bool,
    is_minimized: bool,
) -> Option<&'static str> {
    if is_maximized {
        Some("windowMaximize")
    } else if !is_fullscreen && !is_minimized {
        Some("windowRestore")
    } else {
        None
    }
}

fn fullscreen_change_event(is_fullscreen: bool) -> &'static str {
    if is_fullscreen {
        "windowFullScreenEnter"
    } else {
        "windowFullScreenExit"
    }
}

fn minimized_change_event(
    was_minimized: bool,
    is_minimized: bool,
    is_maximized: bool,
) -> Option<&'static str> {
    if !was_minimized && is_minimized {
        Some("windowMinimize")
    } else if was_minimized && !is_minimized && !is_maximized {
        Some("windowRestore")
    } else {
        None
    }
}

fn emit_window_event(event: &str) {
    ACTIVE_BRIDGE.with(|slot| {
        if let Some(ref bridge) = *slot.borrow() {
            bridge.emit_raw(event, "{}");
        }
    });
}

fn show_startup_error_and_quit(app: &gtk4::Application, detail: &str) {
    eprintln!("Ferry cannot start: {}", detail);
    let hold_guard = app.hold();
    let app_clone = app.clone();
    let dialog = gtk4::AlertDialog::builder()
        .message("Ferry cannot start")
        .detail(detail)
        .buttons(["Quit"])
        .modal(true)
        .build();
    dialog.choose(
        None::<&gtk4::Window>,
        gtk4::gio::Cancellable::NONE,
        move |_| {
            drop(hold_guard);
            app_clone.quit();
        },
    );
}

pub fn build_window(app: &gtk4::Application) {
    let resources = match ResourcePaths::resolve() {
        Ok(r) => r,
        Err(e) => {
            show_startup_error_and_quit(app, &e.to_string());
            return;
        }
    };
    let app_data_dir = match data_dir() {
        Ok(d) => d,
        Err(e) => {
            show_startup_error_and_quit(app, &format!("Could not create data directory: {}", e));
            return;
        }
    };
    let key = match load_or_create_master_key(&app_data_dir) {
        Ok(k) => k,
        Err(e) => {
            show_startup_error_and_quit(app, &format!("Could not open credential vault key: {}", e));
            return;
        }
    };

    PENDING_DIRECT_ENDPOINT.with(|pending| clear_pending_direct_endpoint(&mut pending.borrow_mut()));

    let sidecar = match Sidecar::start(
        &resources,
        &app_data_dir,
        &key,
        |obj, raw| {
            ACTIVE_BRIDGE.with(|slot| {
                if let Some(ref bridge) = *slot.borrow() {
                    bridge.forward_sidecar_message(obj, raw);
                } else {
                    PENDING_DIRECT_ENDPOINT.with(|pending| {
                        buffer_pre_attach_sidecar_event(&mut pending.borrow_mut(), obj, raw);
                    });
                }
            });
        },
        || {
            PENDING_DIRECT_ENDPOINT.with(|pending| {
                clear_pending_direct_endpoint(&mut pending.borrow_mut());
            });
            ACTIVE_BRIDGE.with(|slot| {
                if let Some(ref b) = *slot.borrow() {
                    b.handle_sidecar_exit();
                }
            });
        },
    ) {
        Ok(s) => s,
        Err(e) => {
            show_startup_error_and_quit(app, &format!("Could not start Ferry sidecar: {}", e));
            return;
        }
    };

    let context = WebContext::default().unwrap_or_default();
    register_ferry_scheme(&context, resources.renderer_dir.clone());

    let content_manager = UserContentManager::new();
    let webview = WebView::builder()
        .web_context(&context)
        .user_content_manager(&content_manager)
        .build();

    if let Some(settings) = webkit6::prelude::WebViewExt::settings(&webview) {
        settings.set_enable_developer_extras(std::env::var_os("FERRY_OUT").is_some());
    }

    let window = gtk4::ApplicationWindow::builder()
        .application(app)
        .title("Ferry")
        .default_width(1280)
        .default_height(800)
        .child(&webview)
        .build();

    let bridge = Bridge::attach(webview.clone(), window.clone(), sidecar.clone(), &content_manager);
    ACTIVE_BRIDGE.with(|slot| *slot.borrow_mut() = Some(Rc::clone(&bridge)));
    let pending_endpoint = PENDING_DIRECT_ENDPOINT.with(|pending| {
        take_pending_direct_endpoint(&mut pending.borrow_mut(), sidecar.is_running())
    });
    if let Some((object, raw)) = pending_endpoint {
        bridge.forward_sidecar_message(object, raw);
    }

    attach_drop_target(&webview);
    attach_navigation_policy(&webview);
    attach_crash_recovery(&webview);
    attach_window_lifecycle(&window);

    let close_guard = Rc::new(RefCell::new(CloseGuard::new()));
    let sidecar_on_close = sidecar.clone();
    let guard_on_close = Rc::clone(&close_guard);
    window.connect_close_request(move |win| {
        let (has_active_bridge, bridge_closing) = ACTIVE_BRIDGE.with(|slot| {
            if let Some(ref b) = *slot.borrow() {
                (true, b.is_closing())
            } else {
                (false, false)
            }
        });

        match guard_on_close
            .borrow_mut()
            .on_close_request(has_active_bridge, bridge_closing)
        {
            CloseAction::EmitWindowClose => {
                emit_window_event("windowClose");
                let win_weak = win.downgrade();
                let guard_for_timeout = Rc::clone(&guard_on_close);
                let sidecar_for_timeout = sidecar_on_close.clone();
                glib::timeout_add_local_once(CLOSE_FALLBACK_TIMEOUT, move || {
                    if !guard_for_timeout.borrow_mut().begin_force_close() {
                        return;
                    }
                    ACTIVE_BRIDGE.with(|slot| *slot.borrow_mut() = None);
                    sidecar_for_timeout.shutdown_detached();
                    if let Some(w) = win_weak.upgrade() {
                        w.close();
                    }
                });
                glib::Propagation::Stop
            }
            CloseAction::Wait => glib::Propagation::Stop,
            CloseAction::Proceed => {
                ACTIVE_BRIDGE.with(|slot| *slot.borrow_mut() = None);
                sidecar_on_close.shutdown_detached();
                glib::Propagation::Proceed
            }
        }
    });

    let app_for_watchdog = app.clone();
    let sidecar_for_watchdog = sidecar;
    glib::timeout_add_local_once(watchdog::stall_timeout(), move || {
        if watchdog::prepare_fontconfig_recovery_if_stalled() {
            ACTIVE_BRIDGE.with(|slot| *slot.borrow_mut() = None);
            sidecar_for_watchdog.shutdown();
            app_for_watchdog.quit();
        }
    });

    webview.load_uri("ferry://app/index.html");
    window.present();
}

fn attach_window_lifecycle(window: &gtk4::ApplicationWindow) {
    let is_minimized = Rc::new(Cell::new(false));
    let toplevel_attached = Rc::new(Cell::new(false));

    let minimized_for_max = Rc::clone(&is_minimized);
    window.connect_maximized_notify(move |win| {
        if let Some(event) = maximized_change_event(
            win.is_maximized(),
            win.is_fullscreen(),
            minimized_for_max.get(),
        ) {
            emit_window_event(event);
        }
    });

    window.connect_fullscreened_notify(|win| {
        emit_window_event(fullscreen_change_event(win.is_fullscreen()));
    });

    let minimized_for_toplevel = Rc::clone(&is_minimized);
    window.connect_realize(move |win| {
        if toplevel_attached.get() {
            return;
        }
        let Some(surface) = win.surface() else {
            return;
        };
        let Ok(toplevel) = surface.downcast::<gtk4::gdk::Toplevel>() else {
            return;
        };
        toplevel_attached.set(true);
        let initial_minimized = toplevel
            .state()
            .contains(gtk4::gdk::ToplevelState::MINIMIZED);
        minimized_for_toplevel.set(initial_minimized);

        let win_weak = win.downgrade();
        let minimized_state = Rc::clone(&minimized_for_toplevel);
        toplevel.connect_state_notify(move |tl| {
            let now_minimized = tl.state().contains(gtk4::gdk::ToplevelState::MINIMIZED);
            let prev_minimized = minimized_state.replace(now_minimized);
            let is_maximized = win_weak.upgrade().is_some_and(|w| w.is_maximized());
            if let Some(event) =
                minimized_change_event(prev_minimized, now_minimized, is_maximized)
            {
                emit_window_event(event);
            }
        });
    });
}

fn attach_navigation_policy(webview: &WebView) {
    webview.connect_decide_policy(|_, decision, decision_type| match decision_type {
        PolicyDecisionType::NavigationAction | PolicyDecisionType::NewWindowAction => {
            if let Some(nav) = decision.downcast_ref::<NavigationPolicyDecision>() {
                if let Some(mut action) = nav.navigation_action() {
                    if let Some(req) = action.request() {
                        if let Some(uri) = req.uri() {
                            let uri_str = uri.as_str();
                            if decision_type == PolicyDecisionType::NavigationAction
                                && (is_trusted_app_origin(uri_str)
                                    || uri_str == "about:blank"
                                    || uri_str.starts_with("blob:"))
                            {
                                decision.use_();
                                return true;
                            }
                            if uri_str.starts_with("https://") {
                                let _ = open_external_https(uri_str);
                            }
                        }
                    }
                }
            }
            decision.ignore();
            true
        }
        _ => false,
    });
}

fn attach_crash_recovery(webview: &WebView) {
    webview.connect_web_process_terminated(|view, reason| {
        let recoverable = matches!(
            reason,
            WebProcessTerminationReason::Crashed | WebProcessTerminationReason::ExceededMemoryLimit
        );
        if !recoverable {
            return;
        }
        let allow = RELOAD_GUARD.with(|g| g.borrow_mut().allow(Instant::now()));
        if allow {
            view.load_uri("ferry://app/index.html");
        } else {
            view.load_html(RECOVERY_HTML, Some("ferry://app/"));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifies_direct_endpoint_events_for_startup_buffering() {
        assert!(is_direct_endpoint_event(&serde_json::json!({
            "event": "sidecar:directEndpoint",
            "payload": { "port": 1234, "token": "token" }
        })));
        assert!(!is_direct_endpoint_event(&serde_json::json!({
            "event": "sidecar:ready",
            "payload": {}
        })));
    }

    #[test]
    fn maps_maximized_and_fullscreen_events() {
        assert_eq!(
            maximized_change_event(true, false, false),
            Some("windowMaximize")
        );
        assert_eq!(
            maximized_change_event(false, false, false),
            Some("windowRestore")
        );
        assert_eq!(maximized_change_event(false, true, false), None);
        assert_eq!(maximized_change_event(false, false, true), None);
        assert_eq!(fullscreen_change_event(true), "windowFullScreenEnter");
        assert_eq!(fullscreen_change_event(false), "windowFullScreenExit");
    }

    #[test]
    fn maps_minimized_transitions() {
        assert_eq!(
            minimized_change_event(false, true, false),
            Some("windowMinimize")
        );
        assert_eq!(
            minimized_change_event(true, false, false),
            Some("windowRestore")
        );
        assert_eq!(minimized_change_event(true, false, true), None);
        assert_eq!(minimized_change_event(false, false, false), None);
    }

    #[test]
    fn close_guard_emits_window_close_once_then_proceeds_on_exit() {
        let mut guard = CloseGuard::new();
        assert_eq!(
            guard.on_close_request(true, false),
            CloseAction::EmitWindowClose
        );
        assert_eq!(guard.on_close_request(true, false), CloseAction::Wait);
        assert_eq!(guard.on_close_request(true, true), CloseAction::Proceed);
        assert!(!guard.begin_force_close());
    }

    #[test]
    fn close_guard_allows_fallback_force_close_when_renderer_unresponsive() {
        let mut guard = CloseGuard::new();
        assert_eq!(
            guard.on_close_request(true, false),
            CloseAction::EmitWindowClose
        );
        assert!(guard.begin_force_close());
        assert_eq!(guard.on_close_request(true, false), CloseAction::Proceed);
    }

    #[test]
    fn close_guard_proceeds_without_active_bridge() {
        let mut guard = CloseGuard::new();
        assert_eq!(guard.on_close_request(false, false), CloseAction::Proceed);
    }

    #[test]
    fn buffers_latest_pre_attach_direct_endpoint_and_drains_once_via_take() {
        let mut pending = None;
        let ready = serde_json::json!({
            "event": "sidecar:ready",
            "payload": {}
        });
        let first = serde_json::json!({
            "event": "sidecar:directEndpoint",
            "payload": { "port": 41001, "token": "first" }
        });
        let latest = serde_json::json!({
            "event": "sidecar:directEndpoint",
            "payload": { "port": 41002, "token": "latest" }
        });
        let other = serde_json::json!({
            "event": "tail:line",
            "payload": { "tailId": "t1", "line": "log" }
        });

        buffer_pre_attach_sidecar_event(&mut pending, ready, "ready-raw".to_string());
        assert!(pending.is_none());

        buffer_pre_attach_sidecar_event(&mut pending, first, "first-raw".to_string());
        buffer_pre_attach_sidecar_event(&mut pending, latest.clone(), "latest-raw".to_string());
        buffer_pre_attach_sidecar_event(&mut pending, other, "other-raw".to_string());

        let drained = take_pending_direct_endpoint(&mut pending, true);
        assert_eq!(drained, Some((latest, "latest-raw".to_string())));
        assert!(pending.is_none());
        assert!(take_pending_direct_endpoint(&mut pending, true).is_none());
    }

    #[test]
    fn clears_pending_direct_endpoint_on_sidecar_exit_or_stopped_drain() {
        let mut pending = None;
        let event = serde_json::json!({
            "event": "sidecar:directEndpoint",
            "payload": { "port": 42001, "token": "stale" }
        });

        buffer_pre_attach_sidecar_event(&mut pending, event.clone(), "raw-1".to_string());
        clear_pending_direct_endpoint(&mut pending);
        assert!(pending.is_none());
        assert!(take_pending_direct_endpoint(&mut pending, true).is_none());

        buffer_pre_attach_sidecar_event(&mut pending, event, "raw-2".to_string());
        assert!(take_pending_direct_endpoint(&mut pending, false).is_none());
        assert!(pending.is_none());
    }
}
