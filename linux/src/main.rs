mod bridge;
mod drop;
mod scheme;
mod sidecar;
mod watchdog;
mod window;

use gtk4::glib;
use gtk4::prelude::*;

pub const APP_ID: &str = "com.ferryssh.Ferry";

fn main() -> glib::ExitCode {
    unsafe {
        libc::signal(libc::SIGPIPE, libc::SIG_IGN);
    }

    let args: Vec<String> = std::env::args().collect();
    watchdog::reexec_if_bypassed(&args);

    glib::set_prgname(Some(APP_ID));
    glib::set_application_name("Ferry");

    let app = gtk4::Application::builder().application_id(APP_ID).build();
    let app_for_sigint = app.clone();
    glib::unix_signal_add_local(libc::SIGINT, move || {
        if let Some(win) = app_for_sigint.active_window() {
            win.close();
        } else {
            app_for_sigint.quit();
        }
        glib::ControlFlow::Break
    });
    let app_for_sigterm = app.clone();
    glib::unix_signal_add_local(libc::SIGTERM, move || {
        if let Some(win) = app_for_sigterm.active_window() {
            win.close();
        } else {
            app_for_sigterm.quit();
        }
        glib::ControlFlow::Break
    });

    app.connect_activate(|app| {
        if let Some(existing) = app.active_window() {
            existing.present();
            return;
        }
        window::build_window(app);
    });
    let exit_code = app.run();
    drop(app);
    watchdog::exec_pending_recovery(&args);
    exit_code
}
