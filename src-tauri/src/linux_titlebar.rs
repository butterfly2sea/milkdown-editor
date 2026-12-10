//! Linux: a GTK header bar as the window's titlebar, with back / forward
//! buttons in it — the counterpart of the merged titlebar on macOS. A plain
//! clickable item in the menu bar would be the other option, but GTK treats a
//! click on one as entering the menu bar: the page stops taking input and the
//! item only fires on a second click.

use std::cell::RefCell;

use gtk::prelude::*;
use tauri::{Emitter, WebviewWindow};

struct NavButtons {
    back: gtk::Button,
    forward: gtk::Button,
}

thread_local! {
    // GTK widgets live on the main thread only.
    static NAV: RefCell<Option<NavButtons>> = const { RefCell::new(None) };
}

fn nav_button(icon: &str, window: &WebviewWindow, event: &'static str) -> gtk::Button {
    let button = gtk::Button::from_icon_name(Some(icon), gtk::IconSize::Button);
    button.set_sensitive(false);
    button.set_can_focus(false);
    let window = window.clone();
    button.connect_clicked(move |_| {
        let _ = window.emit(event, ());
    });
    button
}

/// Puts the header bar in and then shows the window, which starts hidden:
/// GTK may ignore a titlebar set on a window that is already mapped.
///
/// `gtk_window()` cannot be used from `setup`: it hands the lookup to the main
/// thread and waits for the answer, and `setup` already is the main thread.
/// `with_webview` runs on the main thread later instead, and the window is
/// the webview's toplevel.
pub fn install_and_show(window: &WebviewWindow, back_event: &'static str, forward_event: &'static str) -> tauri::Result<()> {
    let target = window.clone();
    window.with_webview(move |webview| {
        match webview.inner().toplevel().and_then(|top| top.downcast::<gtk::Window>().ok()) {
            Some(gtk_window) => install(&gtk_window, &target, back_event, forward_event),
            None => eprintln!("[titlebar] no GTK window to put the header bar in"),
        }
        if let Err(err) = target.show() {
            eprintln!("[titlebar] could not show the window: {err}");
        }
    })
}

fn install(gtk_window: &gtk::Window, window: &WebviewWindow, back_event: &'static str, forward_event: &'static str) {
    let header = gtk::HeaderBar::new();
    header.set_show_close_button(true);
    header.set_title(gtk_window.title().as_deref());
    // The page sets the window title (file name, unsaved dot); mirror it.
    // Only on a real change: GTK passes titles between a window and its header
    // bar as well, and an unconditional set keeps the two notifying each other
    // for ever.
    let mirrored = header.clone();
    gtk_window.connect_notify_local(Some("title"), move |win, _| {
        let title = win.title();
        if mirrored.title() != title {
            mirrored.set_title(title.as_deref());
        }
    });

    let back = nav_button("go-previous-symbolic", window, back_event);
    let forward = nav_button("go-next-symbolic", window, forward_event);
    let group = gtk::Box::new(gtk::Orientation::Horizontal, 0);
    group.style_context().add_class("linked");
    group.add(&back);
    group.add(&forward);
    header.pack_start(&group);

    // tao's own button-press handler on the window stops every click, so
    // GTK's built-in "drag the titlebar to move the window" never runs. An
    // event box under the header bar sees the click first and does it here.
    header.style_context().add_class("titlebar");
    let frame = gtk::EventBox::new();
    frame.add(&header);
    let win = gtk_window.clone();
    frame.connect_button_press_event(move |_, event| {
        if event.button() != 1 {
            return gtk::glib::Propagation::Proceed;
        }
        match event.event_type() {
            gtk::gdk::EventType::DoubleButtonPress => {
                if win.is_maximized() {
                    win.unmaximize();
                } else {
                    win.maximize();
                }
            }
            gtk::gdk::EventType::ButtonPress => {
                let (x, y) = event.root();
                win.begin_move_drag(1, x as i32, y as i32, event.time());
            }
            _ => {}
        }
        gtk::glib::Propagation::Stop
    });

    frame.show_all();
    gtk_window.set_titlebar(Some(&frame));
    resize_from_edges(gtk_window, &frame);
    NAV.with(|nav| *nav.borrow_mut() = Some(NavButtons { back, forward }));
}

/// With a header bar GTK draws the window frame itself, and resizing from
/// its edges is again a button press that tao's handler swallows. The generic
/// `event` signal runs before it, so a press on the frame starts the resize
/// here; anything else goes on as usual. GTK takes those presses on small
/// input-only windows around the frame, not on the window itself, so where the
/// press is gets worked out from screen coordinates.
fn resize_from_edges(gtk_window: &gtk::Window, titlebar: &gtk::EventBox) {
    const GRIP: i32 = 6;
    let titlebar = titlebar.clone();
    gtk_window.connect_event(move |win, event| {
        if event.event_type() != gtk::gdk::EventType::ButtonPress || event.button() != Some(1) || win.is_maximized() {
            return gtk::glib::Propagation::Proceed;
        }
        let (Some(content), Some(gdk_window), Some((root_x, root_y))) = (win.child(), win.window(), event.root_coords()) else {
            return gtk::glib::Propagation::Proceed;
        };
        let (_, origin_x, origin_y) = gdk_window.origin();
        // The visible window: from the top of the titlebar to the bottom of
        // the content. Outside it is the shadow GTK reserves for the grip.
        let body = content.allocation();
        let top = titlebar.allocation().y();
        let (left, right, bottom) = (body.x(), body.x() + body.width(), body.y() + body.height());
        let (x, y) = (root_x as i32 - origin_x, root_y as i32 - origin_y);
        let west = x < left + GRIP;
        let east = x >= right - GRIP;
        let north = y < top + GRIP;
        let south = y >= bottom - GRIP;
        use gtk::gdk::WindowEdge;
        let edge = match (north, south, west, east) {
            (true, _, true, _) => WindowEdge::NorthWest,
            (true, _, _, true) => WindowEdge::NorthEast,
            (_, true, true, _) => WindowEdge::SouthWest,
            (_, true, _, true) => WindowEdge::SouthEast,
            (true, ..) => WindowEdge::North,
            (_, true, ..) => WindowEdge::South,
            (_, _, true, _) => WindowEdge::West,
            (_, _, _, true) => WindowEdge::East,
            _ => return gtk::glib::Propagation::Proceed,
        };
        win.begin_resize_drag(edge, 1, root_x as i32, root_y as i32, event.time());
        gtk::glib::Propagation::Stop
    });
}

/// Main thread only, like everything GTK.
pub fn set_nav_state(can_go_back: bool, can_go_forward: bool, back_label: &str, forward_label: &str) {
    NAV.with(|nav| {
        if let Some(buttons) = nav.borrow().as_ref() {
            buttons.back.set_sensitive(can_go_back);
            buttons.forward.set_sensitive(can_go_forward);
            buttons.back.set_tooltip_text(Some(back_label));
            buttons.forward.set_tooltip_text(Some(forward_label));
        }
    });
}
