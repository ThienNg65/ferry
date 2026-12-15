use std::cell::RefCell;
use std::rc::Rc;
use std::time::Instant;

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

thread_local! {
    static RELOAD_GUARD: RefCell<ReloadGuard> = const { RefCell::new(ReloadGuard::new()) };
    static ACTIVE_BRIDGE: RefCell<Option<Rc<Bridge>>> = const { RefCell::new(None) };
}

pub fn build_window(app: &gtk4::Application) {
    let resources = match ResourcePaths::resolve() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Ferry cannot start: {}", e);
            app.quit();
            return;
        }
    };
    let app_data_dir = match data_dir() {
        Ok(d) => d,
        Err(e) => {
            eprintln!("Ferry cannot create data directory: {}", e);
            app.quit();
            return;
        }
    };
    let key = match load_or_create_master_key(&app_data_dir) {
        Ok(k) => k,
        Err(e) => {
            eprintln!("Ferry cannot open credential vault key: {}", e);
            app.quit();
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

    let sidecar = match Sidecar::start(
        &resources,
        &app_data_dir,
        &key,
        |obj, raw| {
            ACTIVE_BRIDGE.with(|slot| {
                if let Some(ref b) = *slot.borrow() {
                    b.forward_sidecar_message(obj, raw);
                }
            });
        },
        || {
            ACTIVE_BRIDGE.with(|slot| {
                if let Some(ref b) = *slot.borrow() {
                    b.handle_sidecar_exit();
                }
            });
        },
    ) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("Could not start Ferry sidecar: {}", e);
            app.quit();
            return;
        }
    };

    let bridge = Bridge::attach(webview.clone(), window.clone(), sidecar.clone(), &content_manager);
    ACTIVE_BRIDGE.with(|slot| *slot.borrow_mut() = Some(bridge));

    attach_drop_target(&webview);
    attach_navigation_policy(&webview);
    attach_crash_recovery(&webview);

    let sidecar_on_close = sidecar.clone();
    window.connect_close_request(move |_| {
        ACTIVE_BRIDGE.with(|slot| *slot.borrow_mut() = None);
        sidecar_on_close.shutdown();
        glib::Propagation::Proceed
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

fn attach_navigation_policy(webview: &WebView) {
    webview.connect_decide_policy(|_, decision, decision_type| match decision_type {
        PolicyDecisionType::NavigationAction | PolicyDecisionType::NewWindowAction => {
            if let Some(nav) = decision.downcast_ref::<NavigationPolicyDecision>() {
                if let Some(mut action) = nav.navigation_action() {
                    if let Some(req) = action.request() {
                        if let Some(uri) = req.uri() {
                            let uri_str = uri.as_str();
                            if decision_type == PolicyDecisionType::NavigationAction
                                && is_trusted_app_origin(uri_str)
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
        }
    });
}
