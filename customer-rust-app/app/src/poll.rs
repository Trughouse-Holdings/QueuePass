//! Spec 042 research R8 (parity SP6, SP11; `customer-app/src/use-season-map.ts` `usePoll`): reads
//! with `read` every `every_ms` while `active` and the document is visible: at once when started
//! (or when `key` changes), stopped while hidden and read at once on becoming visible. One read at
//! a time; `read` says whether it succeeded, and after a failure the next read waits 1 s, doubling
//! to 10 s, until one succeeds (`core::pass_hold::Poll`). The callback returned reads at once
//! (after the read in flight, if any), as after a hold, release, refusal or run-out. With
//! `immediate` false, the first read waits `every_ms` (what it reads was just loaded).

use std::{cell::RefCell, future::Future, pin::Pin, rc::Rc, time::Duration};

use customer_rust_core::pass_hold::Poll;
use leptos::{prelude::*, task::spawn_local};
use wasm_bindgen::{JsCast, closure::Closure};

type Read = Box<dyn Fn() -> Pin<Box<dyn Future<Output = bool>>>>;

struct State {
    timer: Option<TimeoutHandle>,
    poll: Poll,
    running: bool,
    in_flight: bool,
    again: bool,
    /// Raised on each restart, so an answer to an older run schedules nothing.
    generation: u64,
}

struct Poller {
    state: RefCell<State>,
    read: Read,
    every_ms: u32,
}

fn visible() -> bool {
    document().visibility_state() != web_sys::VisibilityState::Hidden
}

impl Poller {
    fn stop_timer(&self) {
        if let Some(t) = self.state.borrow_mut().timer.take() {
            t.clear();
        }
    }

    fn schedule(self: &Rc<Self>, ms: u32) {
        let me = self.clone();
        let handle =
            set_timeout_with_handle(move || me.run(), Duration::from_millis(u64::from(ms))).ok();
        self.state.borrow_mut().timer = handle;
    }

    fn run(self: &Rc<Self>) {
        self.stop_timer();
        let generation = {
            let mut s = self.state.borrow_mut();
            if !s.running || !visible() {
                return;
            }
            if s.in_flight {
                s.again = true;
                return;
            }
            s.in_flight = true;
            s.generation
        };
        let fut = (self.read)();
        let me = self.clone();
        spawn_local(async move {
            let ok = fut.await;
            let next = {
                let mut s = me.state.borrow_mut();
                s.in_flight = false;
                if !s.running {
                    return;
                }
                if s.generation == generation {
                    if ok {
                        s.poll.ok();
                    } else {
                        s.poll.failed();
                    }
                }
                if s.again {
                    s.again = false;
                    None
                } else if s.generation == generation {
                    Some(s.poll.next_delay())
                } else {
                    return;
                }
            };
            match next {
                None => me.run(),
                Some(ms) if visible() => me.schedule(ms),
                Some(_) => {}
            }
        });
    }

    fn restart(self: &Rc<Self>, active: bool, immediate: bool) {
        self.stop_timer();
        {
            let mut s = self.state.borrow_mut();
            s.generation += 1;
            s.poll.ok();
            s.running = active;
        }
        if !active {
            return;
        }
        if immediate {
            self.run();
        } else if visible() {
            self.schedule(self.every_ms);
        }
    }
}

/// `usePoll`: see the module's notes. The returned callback reads at once.
pub fn use_poll<F, Fut>(
    read: F,
    every_ms: u32,
    active: Signal<bool>,
    key: Signal<String>,
    immediate: bool,
) -> Callback<()>
where
    F: Fn() -> Fut + 'static,
    Fut: Future<Output = bool> + 'static,
{
    let poller = Rc::new(Poller {
        state: RefCell::new(State {
            timer: None,
            poll: Poll::new(every_ms),
            running: false,
            in_flight: false,
            again: false,
            generation: 0,
        }),
        read: Box::new(move || Box::pin(read())),
        every_ms,
    });
    let stored = StoredValue::new_local(poller.clone());

    Effect::new(move |_| {
        let on = active.get();
        key.track();
        stored.with_value(|p| p.restart(on, immediate));
    });

    let on_visibility = {
        let p = poller.clone();
        Closure::<dyn Fn()>::new(move || {
            if visible() {
                p.run();
            } else {
                p.stop_timer();
            }
        })
    };
    let _ = document().add_event_listener_with_callback(
        "visibilitychange",
        on_visibility.as_ref().unchecked_ref(),
    );
    let on_visibility = StoredValue::new_local(on_visibility);
    drop(poller);
    on_cleanup(move || {
        stored.try_with_value(|p| {
            p.state.borrow_mut().running = false;
            p.stop_timer();
        });
        on_visibility.with_value(|cb| {
            let _ = document().remove_event_listener_with_callback(
                "visibilitychange",
                cb.as_ref().unchecked_ref(),
            );
        });
    });

    Callback::new(move |()| {
        stored.with_value(|p| p.run());
    })
}
