// Copyright 2018-2026 the Deno authors. MIT license.

#![allow(
  clippy::disallowed_methods,
  reason = "tests use the real fs and clock"
)]

use std::cell::Cell;
use std::cell::RefCell;
use std::ffi::c_char;
use std::ffi::c_void;
use std::future::poll_fn;
use std::rc::Rc;
use std::task::Poll;

use super::tcp::AF_INET;
use super::tcp::sockaddr_in;
use crate::JsRuntime;
use crate::PollEventLoopOptions;
use crate::uv_compat::*;

fn assert_ok(status: i32) {
  assert_eq!(status, 0);
}

async fn run_test(f: impl AsyncFnOnce(&mut JsRuntime, *mut uv_loop_t)) {
  let mut runtime = JsRuntime::new(Default::default());
  let uv_loop = runtime
    .uv_loop_ptr()
    .expect("JsRuntime should have a uv loop");
  f(&mut runtime, uv_loop).await;
}

/// Tick the event loop once with a real waker (so tokio's reactor works).
async fn tick(runtime: &mut JsRuntime) {
  poll_fn(|cx| {
    let _ = runtime.poll_event_loop(cx, PollEventLoopOptions::default());
    Poll::Ready(())
  })
  .await;
}

// ========== Loop lifecycle ==========

#[tokio::test(flavor = "current_thread")]
async fn loop_init_and_close() {
  let uv_loop = Box::into_raw(Box::<uv_loop_t>::new_uninit());
  unsafe {
    assert_ok(uv_loop_init(uv_loop.cast()));
    assert_ok(uv_loop_close(uv_loop.cast()));
    let _ = Box::from_raw(uv_loop);
  }
}

#[tokio::test(flavor = "current_thread")]
async fn uv_now_returns_nonzero_after_delay() {
  run_test(async |_runtime, uv_loop| {
    let t1 = unsafe { uv_now(uv_loop) };
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let t2 = unsafe { uv_now(uv_loop) };
    assert!(t2 >= t1);
  })
  .await;
}

// ========== Timer tests ==========

#[tokio::test(flavor = "current_thread")]
async fn timer_init_sets_fields() {
  run_test(async |_runtime, uv_loop| {
    let mut timer = std::mem::MaybeUninit::<uv_timer_t>::uninit();
    unsafe {
      assert_ok(uv_timer_init(uv_loop, timer.as_mut_ptr()));
      let timer = timer.assume_init_ref();
      assert_eq!(timer.r#type, uv_handle_type::UV_TIMER);
      assert_eq!(timer.loop_, uv_loop);
      assert!(timer.data.is_null());
      assert_eq!(uv_is_active(timer as *const _ as *const uv_handle_t), 0);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn timer_fires_callback() {
  run_test(async |runtime, uv_loop| {
    let fired = Rc::new(Cell::new(false));
    let fired_ptr = Rc::into_raw(fired.clone());

    unsafe extern "C" fn timer_cb(handle: *mut uv_timer_t) {
      let fired = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      fired.set(true);
      // Re-leak so the Rc lives until the test checks it.
      let _ = Rc::into_raw(fired);
    }

    let mut timer = std::mem::MaybeUninit::<uv_timer_t>::uninit();
    unsafe {
      uv_timer_init(uv_loop, timer.as_mut_ptr());
      let timer = timer.as_mut_ptr();
      (*timer).data = fired_ptr as *mut c_void;
      uv_timer_start(timer, timer_cb, 0, 0);
      assert_eq!(uv_is_active(timer as *const uv_handle_t), 1);
    }

    // Tick the event loop so timers fire.
    tick(runtime).await;

    assert!(fired.get());

    // Clean up the leaked Rc.
    unsafe {
      Rc::from_raw(fired_ptr);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn timer_repeat() {
  run_test(async |runtime, uv_loop| {
    let count = Rc::new(Cell::new(0u32));
    let count_ptr = Rc::into_raw(count.clone());

    unsafe extern "C" fn timer_cb(handle: *mut uv_timer_t) {
      let count = unsafe { Rc::from_raw((*handle).data as *const Cell<u32>) };
      count.set(count.get() + 1);
      let _ = Rc::into_raw(count);
    }

    let mut timer = std::mem::MaybeUninit::<uv_timer_t>::uninit();
    let timer_ptr = timer.as_mut_ptr();
    unsafe {
      uv_timer_init(uv_loop, timer_ptr);
      (*timer_ptr).data = count_ptr as *mut c_void;
      // repeat every 1ms, first fire at 0ms
      uv_timer_start(timer_ptr, timer_cb, 0, 1);
    }

    // Tick a few times with small delays.
    for _ in 0..5 {
      tick(runtime).await;
      tokio::time::sleep(std::time::Duration::from_millis(2)).await;
    }

    let final_count = count.get();
    assert!(
      final_count >= 2,
      "Expected repeat timer to fire at least twice, got {final_count}"
    );

    unsafe {
      uv_timer_stop(timer_ptr);
    }

    // Clean up.
    unsafe {
      Rc::from_raw(count_ptr);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn timer_stop_prevents_firing() {
  run_test(async |runtime, uv_loop| {
    let fired = Rc::new(Cell::new(false));
    let fired_ptr = Rc::into_raw(fired.clone());

    unsafe extern "C" fn timer_cb(handle: *mut uv_timer_t) {
      let fired = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      fired.set(true);
      let _ = Rc::into_raw(fired);
    }

    let mut timer = std::mem::MaybeUninit::<uv_timer_t>::uninit();
    let timer_ptr = timer.as_mut_ptr();
    unsafe {
      uv_timer_init(uv_loop, timer_ptr);
      (*timer_ptr).data = fired_ptr as *mut c_void;
      uv_timer_start(timer_ptr, timer_cb, 10, 0);
      uv_timer_stop(timer_ptr);
      assert_eq!(uv_is_active(timer_ptr as *const uv_handle_t), 0);
    }

    tick(runtime).await;
    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    tick(runtime).await;

    assert!(!fired.get());

    unsafe {
      Rc::from_raw(fired_ptr);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn timer_again_requires_repeat() {
  run_test(async |_runtime, uv_loop| {
    unsafe extern "C" fn noop_cb(_: *mut uv_timer_t) {}

    let mut timer = std::mem::MaybeUninit::<uv_timer_t>::uninit();
    let timer_ptr = timer.as_mut_ptr();
    unsafe {
      uv_timer_init(uv_loop, timer_ptr);

      // uv_timer_again on a never-started timer returns UV_EINVAL
      // (because cb is None).
      let status = uv_timer_again(timer_ptr);
      assert_eq!(status, UV_EINVAL);

      // Start with repeat = 0
      uv_timer_start(timer_ptr, noop_cb, 100, 0);
      // uv_timer_again with repeat=0 is a no-op (returns 0), matching libuv.
      let status = uv_timer_again(timer_ptr);
      assert_ok(status);

      // Set repeat, then again should succeed and restart the timer
      uv_timer_set_repeat(timer_ptr, 50);
      assert_eq!(uv_timer_get_repeat(timer_ptr), 50);
      let status = uv_timer_again(timer_ptr);
      assert_ok(status);

      uv_timer_stop(timer_ptr);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn timer_get_set_repeat() {
  run_test(async |_runtime, uv_loop| {
    let mut timer = std::mem::MaybeUninit::<uv_timer_t>::uninit();
    let timer_ptr = timer.as_mut_ptr();
    unsafe {
      uv_timer_init(uv_loop, timer_ptr);
      assert_eq!(uv_timer_get_repeat(timer_ptr), 0);
      uv_timer_set_repeat(timer_ptr, 42);
      assert_eq!(uv_timer_get_repeat(timer_ptr), 42);
    }
  })
  .await;
}

// ========== Idle tests ==========

#[tokio::test(flavor = "current_thread")]
async fn idle_fires_callback() {
  run_test(async |runtime, uv_loop| {
    let fired = Rc::new(Cell::new(false));
    let fired_ptr = Rc::into_raw(fired.clone());

    unsafe extern "C" fn idle_cb(handle: *mut uv_idle_t) {
      let fired = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      fired.set(true);
      let _ = Rc::into_raw(fired);
    }

    let mut idle = std::mem::MaybeUninit::<uv_idle_t>::uninit();
    let idle_ptr = idle.as_mut_ptr();
    unsafe {
      uv_idle_init(uv_loop, idle_ptr);
      (*idle_ptr).data = fired_ptr as *mut c_void;
      uv_idle_start(idle_ptr, idle_cb);
      assert_eq!(uv_is_active(idle_ptr as *const uv_handle_t), 1);
    }

    tick(runtime).await;
    assert!(fired.get());

    unsafe {
      uv_idle_stop(idle_ptr);
      assert_eq!(uv_is_active(idle_ptr as *const uv_handle_t), 0);
      Rc::from_raw(fired_ptr);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn idle_stop_prevents_further_callbacks() {
  run_test(async |runtime, uv_loop| {
    let count = Rc::new(Cell::new(0u32));
    let count_ptr = Rc::into_raw(count.clone());

    unsafe extern "C" fn idle_cb(handle: *mut uv_idle_t) {
      let count = unsafe { Rc::from_raw((*handle).data as *const Cell<u32>) };
      count.set(count.get() + 1);
      let _ = Rc::into_raw(count);
    }

    let mut idle = std::mem::MaybeUninit::<uv_idle_t>::uninit();
    let idle_ptr = idle.as_mut_ptr();
    unsafe {
      uv_idle_init(uv_loop, idle_ptr);
      (*idle_ptr).data = count_ptr as *mut c_void;
      uv_idle_start(idle_ptr, idle_cb);
    }

    tick(runtime).await;
    let after_first = count.get();
    assert!(after_first >= 1);

    unsafe { uv_idle_stop(idle_ptr) };

    tick(runtime).await;
    assert_eq!(count.get(), after_first, "idle should not fire after stop");

    unsafe {
      Rc::from_raw(count_ptr);
    }
  })
  .await;
}

// ========== Prepare tests ==========

#[tokio::test(flavor = "current_thread")]
async fn prepare_fires_callback() {
  run_test(async |runtime, uv_loop| {
    let fired = Rc::new(Cell::new(false));
    let fired_ptr = Rc::into_raw(fired.clone());

    unsafe extern "C" fn prepare_cb(handle: *mut uv_prepare_t) {
      let fired = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      fired.set(true);
      let _ = Rc::into_raw(fired);
    }

    let mut prepare = std::mem::MaybeUninit::<uv_prepare_t>::uninit();
    let prepare_ptr = prepare.as_mut_ptr();
    unsafe {
      uv_prepare_init(uv_loop, prepare_ptr);
      (*prepare_ptr).data = fired_ptr as *mut c_void;
      uv_prepare_start(prepare_ptr, prepare_cb);
      assert_eq!(uv_is_active(prepare_ptr as *const uv_handle_t), 1);
    }

    tick(runtime).await;
    assert!(fired.get());

    unsafe {
      uv_prepare_stop(prepare_ptr);
      assert_eq!(uv_is_active(prepare_ptr as *const uv_handle_t), 0);
      Rc::from_raw(fired_ptr);
    }
  })
  .await;
}

// ========== Check tests ==========

#[tokio::test(flavor = "current_thread")]
async fn check_fires_callback() {
  run_test(async |runtime, uv_loop| {
    let fired = Rc::new(Cell::new(false));
    let fired_ptr = Rc::into_raw(fired.clone());

    unsafe extern "C" fn check_cb(handle: *mut uv_check_t) {
      let fired = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      fired.set(true);
      let _ = Rc::into_raw(fired);
    }

    let mut check = std::mem::MaybeUninit::<uv_check_t>::uninit();
    let check_ptr = check.as_mut_ptr();
    unsafe {
      uv_check_init(uv_loop, check_ptr);
      (*check_ptr).data = fired_ptr as *mut c_void;
      uv_check_start(check_ptr, check_cb);
      assert_eq!(uv_is_active(check_ptr as *const uv_handle_t), 1);
    }

    tick(runtime).await;
    assert!(fired.get());

    unsafe {
      uv_check_stop(check_ptr);
      assert_eq!(uv_is_active(check_ptr as *const uv_handle_t), 0);
      Rc::from_raw(fired_ptr);
    }
  })
  .await;
}

// ========== uv_close tests ==========

#[tokio::test(flavor = "current_thread")]
async fn close_fires_callback() {
  run_test(async |runtime, uv_loop| {
    let closed = Rc::new(Cell::new(false));
    let closed_ptr = Rc::into_raw(closed.clone());

    unsafe extern "C" fn close_cb(handle: *mut uv_handle_t) {
      let closed = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      closed.set(true);
      let _ = Rc::into_raw(closed);
    }

    let mut timer = std::mem::MaybeUninit::<uv_timer_t>::uninit();
    let timer_ptr = timer.as_mut_ptr();
    unsafe {
      uv_timer_init(uv_loop, timer_ptr);
      (*timer_ptr).data = closed_ptr as *mut c_void;
      assert_eq!(uv_is_closing(timer_ptr as *const uv_handle_t), 0);
      uv_close(timer_ptr as *mut uv_handle_t, Some(close_cb));
      assert_eq!(uv_is_closing(timer_ptr as *const uv_handle_t), 1);
    }

    tick(runtime).await;
    assert!(closed.get());

    unsafe {
      Rc::from_raw(closed_ptr);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn close_without_callback() {
  run_test(async |runtime, uv_loop| {
    let mut idle = std::mem::MaybeUninit::<uv_idle_t>::uninit();
    let idle_ptr = idle.as_mut_ptr();
    unsafe {
      uv_idle_init(uv_loop, idle_ptr);
      uv_close(idle_ptr as *mut uv_handle_t, None);
      assert_eq!(uv_is_closing(idle_ptr as *const uv_handle_t), 1);
    }
    // Should not crash.
    tick(runtime).await;
  })
  .await;
}

// ========== uv_ref / uv_unref ==========

#[tokio::test(flavor = "current_thread")]
async fn ref_unref_toggle() {
  run_test(async |_runtime, uv_loop| {
    let mut timer = std::mem::MaybeUninit::<uv_timer_t>::uninit();
    let timer_ptr = timer.as_mut_ptr();
    unsafe {
      uv_timer_init(uv_loop, timer_ptr);
      let handle = timer_ptr as *mut uv_handle_t;
      // Timer starts ref'd by default.
      assert_ne!((*handle).flags & 0x2, 0); // UV_HANDLE_REF

      uv_unref(handle);
      assert_eq!((*handle).flags & 0x2, 0);

      uv_ref(handle);
      assert_ne!((*handle).flags & 0x2, 0);
    }
  })
  .await;
}

// ========== uv_ip4_addr ==========

#[tokio::test(flavor = "current_thread")]
async fn ip4_addr_parses_correctly() {
  let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
  let ip = std::ffi::CString::new("127.0.0.1").unwrap();
  unsafe {
    assert_ok(uv_ip4_addr(ip.as_ptr(), 8080, addr.as_mut_ptr()));
    let addr = addr.assume_init_ref();
    assert_eq!(addr.sin_family as i32, AF_INET);
    assert_eq!(u16::from_be(addr.sin_port), 8080);
    // 127.0.0.1 in network byte order
    let expected = u32::from(std::net::Ipv4Addr::new(127, 0, 0, 1)).to_be();
    assert_eq!(addr.sin_addr.s_addr, expected);
  }
}

#[tokio::test(flavor = "current_thread")]
async fn ip4_addr_invalid_string() {
  let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
  let ip = std::ffi::CString::new("not-an-ip").unwrap();
  unsafe {
    let status = uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());
    assert_eq!(status, UV_EINVAL);
  }
}

// ========== TCP init ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_init_sets_fields() {
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      assert_ok(uv_tcp_init(uv_loop, tcp_ptr));
      let tcp = tcp.assume_init_ref();
      assert_eq!(tcp.r#type, uv_handle_type::UV_TCP);
      assert_eq!(tcp.loop_, uv_loop);
      assert!(tcp.data.is_null());
    }
  })
  .await;
}

// ========== TCP bind / listen / accept ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_bind_and_listen() {
  run_test(async |_runtime, uv_loop| {
    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);

      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());

      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));

      unsafe extern "C" fn on_connection(_: *mut uv_stream_t, _: i32) {}

      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        128,
        Some(on_connection),
      ));

      assert_eq!(uv_is_active(server_ptr as *const uv_handle_t), 1);

      // Verify getsockname works after listen
      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      assert_ok(uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      ));
      let name = name.assume_init_ref();
      let port = u16::from_be(name.sin_port);
      assert!(port > 0, "Expected OS-assigned port > 0, got {port}");

      uv_close(server_ptr as *mut uv_handle_t, None);
    }
  })
  .await;
}

// ========== TCP connect + I/O ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_connect_and_echo() {
  run_test(async |runtime, uv_loop| {
    // --- Set up a server ---
    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();

    unsafe extern "C" fn on_connection(server: *mut uv_stream_t, status: i32) {
      assert_eq!(status, 0);
      // We don't accept here; the test drives accept manually.
      let _ = server;
    }

    let server_port: u16;
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);

      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());

      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));

      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        128,
        Some(on_connection),
      ));

      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      server_port = u16::from_be(name.assume_init_ref().sin_port);
    }

    // --- Connect a client ---
    let connected = Rc::new(Cell::new(false));
    let connected_ptr = Rc::into_raw(connected.clone());

    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      assert_eq!(status, 0);
      let connected = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      connected.set(true);
      let _ = Rc::into_raw(connected);
    }

    let mut client = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let client_ptr = client.as_mut_ptr();
    let mut connect_req = std::mem::MaybeUninit::<uv_connect_t>::uninit();
    let connect_req_ptr = connect_req.as_mut_ptr();

    unsafe {
      uv_tcp_init(uv_loop, client_ptr);
      uv_tcp_nodelay(client_ptr, 1);

      (*connect_req_ptr).data = connected_ptr as *mut c_void;

      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), server_port as i32, addr.as_mut_ptr());

      assert_ok(uv_tcp_connect(
        connect_req_ptr,
        client_ptr,
        addr.as_ptr() as *const c_void,
        Some(on_connect),
      ));
    }

    // Poll until connected.
    for _ in 0..100 {
      tick(runtime).await;
      if connected.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }
    assert!(connected.get(), "Client should have connected");

    // Clean up.
    unsafe {
      uv_close(client_ptr as *mut uv_handle_t, None);
      uv_close(server_ptr as *mut uv_handle_t, None);
      Rc::from_raw(connected_ptr);
    }
    tick(runtime).await;
  })
  .await;
}

// ========== TCP nodelay ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_nodelay() {
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      // Should not error even without a stream.
      assert_ok(uv_tcp_nodelay(tcp_ptr, 1));
      assert_ok(uv_tcp_nodelay(tcp_ptr, 0));
    }
  })
  .await;
}

// ========== TCP keepalive / simultaneous_accepts ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_keepalive_without_socket_is_ok() {
  // Without an underlying socket the request is recorded (and applied
  // later when the socket is created) rather than erroring.
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      assert_ok(uv_tcp_keepalive(tcp_ptr, 1, 60));
      assert_eq!((*tcp_ptr).internal_keepalive, Some((true, 60)));
      assert_ok(uv_tcp_simultaneous_accepts(tcp_ptr, 1));
    }
  })
  .await;
}

/// Regression test for tedious/mssql ECONNRESET (denoland/deno#34729):
/// `socket.setKeepAlive()` must actually toggle `SO_KEEPALIVE` on the
/// underlying socket. The native TCPWrap rewrite had regressed this to a
/// silent no-op, so libraries that rely on TCP keepalive to keep
/// tunneled/long-lived connections alive lost that protection.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_keepalive_sets_so_keepalive_on_connected_socket() {
  use std::os::unix::io::AsRawFd;

  run_test(async |runtime, uv_loop| {
    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();

    unsafe extern "C" fn on_connection(_: *mut uv_stream_t, status: i32) {
      assert_eq!(status, 0);
    }

    let server_port: u16;
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());
      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));
      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        128,
        Some(on_connection),
      ));
      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      server_port = u16::from_be(name.assume_init_ref().sin_port);
    }

    let connected = Rc::new(Cell::new(false));
    let connected_ptr = Rc::into_raw(connected.clone());

    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      assert_eq!(status, 0);
      let connected = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      connected.set(true);
      let _ = Rc::into_raw(connected);
    }

    let mut client = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let client_ptr = client.as_mut_ptr();
    let mut connect_req = std::mem::MaybeUninit::<uv_connect_t>::uninit();
    let connect_req_ptr = connect_req.as_mut_ptr();

    unsafe {
      uv_tcp_init(uv_loop, client_ptr);
      (*connect_req_ptr).data = connected_ptr as *mut c_void;
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), server_port as i32, addr.as_mut_ptr());
      assert_ok(uv_tcp_connect(
        connect_req_ptr,
        client_ptr,
        addr.as_ptr() as *const c_void,
        Some(on_connect),
      ));
    }

    // Generous budget so the test stays reliable on slow/loaded CI runners.
    for _ in 0..2000 {
      tick(runtime).await;
      if connected.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }
    assert!(connected.get(), "Client should have connected");

    unsafe {
      // Enable keepalive on the connected client and confirm the kernel
      // socket actually has SO_KEEPALIVE set.
      assert_ok(uv_tcp_keepalive(client_ptr, 1, 45));
      let fd = (*client_ptr)
        .internal_stream
        .as_ref()
        .expect("connected client should have a stream")
        .as_raw_fd();

      let mut val: libc::c_int = 0;
      let mut len = std::mem::size_of::<libc::c_int>() as libc::socklen_t;
      let rc = libc::getsockopt(
        fd,
        libc::SOL_SOCKET,
        libc::SO_KEEPALIVE,
        &mut val as *mut _ as *mut c_void,
        &mut len,
      );
      assert_eq!(rc, 0, "getsockopt(SO_KEEPALIVE) failed");
      assert_ne!(val, 0, "SO_KEEPALIVE should be enabled");

      // Linux exposes the idle delay via TCP_KEEPIDLE; verify it was set.
      #[cfg(any(target_os = "linux", target_os = "android"))]
      {
        let mut idle: libc::c_int = 0;
        let mut ilen = std::mem::size_of::<libc::c_int>() as libc::socklen_t;
        let rc = libc::getsockopt(
          fd,
          libc::IPPROTO_TCP,
          libc::TCP_KEEPIDLE,
          &mut idle as *mut _ as *mut c_void,
          &mut ilen,
        );
        assert_eq!(rc, 0, "getsockopt(TCP_KEEPIDLE) failed");
        assert_eq!(idle, 45, "TCP_KEEPIDLE should match requested delay");
      }

      // Disabling clears SO_KEEPALIVE again.
      assert_ok(uv_tcp_keepalive(client_ptr, 0, 0));
      let mut val2: libc::c_int = 1;
      let mut len2 = std::mem::size_of::<libc::c_int>() as libc::socklen_t;
      libc::getsockopt(
        fd,
        libc::SOL_SOCKET,
        libc::SO_KEEPALIVE,
        &mut val2 as *mut _ as *mut c_void,
        &mut len2,
      );
      assert_eq!(val2, 0, "SO_KEEPALIVE should be disabled");

      uv_close(client_ptr as *mut uv_handle_t, None);
      uv_close(server_ptr as *mut uv_handle_t, None);
      Rc::from_raw(connected_ptr);
    }
    tick(runtime).await;
  })
  .await;
}

// ========== uv_read_stop ==========

#[tokio::test(flavor = "current_thread")]
async fn read_stop_clears_reading() {
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);

      unsafe extern "C" fn alloc_cb(
        _: *mut uv_handle_t,
        _: usize,
        _: *mut uv_buf_t,
      ) {
      }
      unsafe extern "C" fn read_cb(
        _: *mut uv_stream_t,
        _: isize,
        _: *const uv_buf_t,
      ) {
      }

      uv_read_start(tcp_ptr as *mut uv_stream_t, Some(alloc_cb), Some(read_cb));
      assert_eq!(uv_is_active(tcp_ptr as *const uv_handle_t), 1);

      uv_read_stop(tcp_ptr as *mut uv_stream_t);
      assert_eq!(uv_is_active(tcp_ptr as *const uv_handle_t), 0);
    }
  })
  .await;
}

// ========== uv_try_write without stream ==========

#[tokio::test(flavor = "current_thread")]
async fn try_write_no_stream_returns_ebadf() {
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      let data = b"hello";
      let result = uv_try_write(tcp_ptr as *mut uv_stream_t, data);
      assert_eq!(result, UV_EBADF);
    }
  })
  .await;
}

// ========== new_* constructors ==========

#[test]
fn new_tcp_constructor() {
  let tcp = new_tcp();
  assert_eq!(tcp.r#type, uv_handle_type::UV_TCP);
  assert!(tcp.data.is_null());
  assert!(tcp.loop_.is_null());
}

#[test]
fn new_write_constructor() {
  let w = new_write();
  assert_eq!(w.r#type, 0);
  assert!(w.data.is_null());
  assert!(w.handle.is_null());
}

#[test]
fn new_connect_constructor() {
  let c = new_connect();
  assert_eq!(c.r#type, 0);
  assert!(c.data.is_null());
  assert!(c.handle.is_null());
}

#[test]
fn new_shutdown_constructor() {
  let s = new_shutdown();
  assert_eq!(s.r#type, 0);
  assert!(s.data.is_null());
  assert!(s.handle.is_null());
}

// ========== Phase ordering ==========

#[tokio::test(flavor = "current_thread")]
async fn phase_ordering_idle_prepare_check() {
  run_test(async |runtime, uv_loop| {
    // Verify that idle runs before prepare, and prepare before check,
    // by recording the order callbacks fire in.
    let order = Rc::new(RefCell::new(Vec::<&'static str>::new()));

    let order_idle = Rc::into_raw(order.clone());
    let order_prepare = Rc::into_raw(order.clone());
    let order_check = Rc::into_raw(order.clone());

    unsafe extern "C" fn idle_cb(handle: *mut uv_idle_t) {
      let order = unsafe {
        Rc::from_raw((*handle).data as *const RefCell<Vec<&'static str>>)
      };
      order.borrow_mut().push("idle");
      let _ = Rc::into_raw(order);
    }
    unsafe extern "C" fn prepare_cb(handle: *mut uv_prepare_t) {
      let order = unsafe {
        Rc::from_raw((*handle).data as *const RefCell<Vec<&'static str>>)
      };
      order.borrow_mut().push("prepare");
      let _ = Rc::into_raw(order);
    }
    unsafe extern "C" fn check_cb(handle: *mut uv_check_t) {
      let order = unsafe {
        Rc::from_raw((*handle).data as *const RefCell<Vec<&'static str>>)
      };
      order.borrow_mut().push("check");
      let _ = Rc::into_raw(order);
    }

    let mut idle = std::mem::MaybeUninit::<uv_idle_t>::uninit();
    let mut prepare = std::mem::MaybeUninit::<uv_prepare_t>::uninit();
    let mut check = std::mem::MaybeUninit::<uv_check_t>::uninit();

    unsafe {
      uv_idle_init(uv_loop, idle.as_mut_ptr());
      (*idle.as_mut_ptr()).data = order_idle as *mut c_void;
      uv_idle_start(idle.as_mut_ptr(), idle_cb);

      uv_prepare_init(uv_loop, prepare.as_mut_ptr());
      (*prepare.as_mut_ptr()).data = order_prepare as *mut c_void;
      uv_prepare_start(prepare.as_mut_ptr(), prepare_cb);

      uv_check_init(uv_loop, check.as_mut_ptr());
      (*check.as_mut_ptr()).data = order_check as *mut c_void;
      uv_check_start(check.as_mut_ptr(), check_cb);
    }

    tick(runtime).await;

    let phases = order.borrow();
    // The runtime runs: timers -> idle -> prepare -> I/O -> check -> close
    // (matching libuv's phase ordering)
    assert!(
      phases.len() >= 3,
      "Expected at least 3 phases, got {:?}",
      *phases
    );

    // Find first occurrence of each.
    let idle_idx = phases.iter().position(|&s| s == "idle").unwrap();
    let prepare_idx = phases.iter().position(|&s| s == "prepare").unwrap();
    let check_idx = phases.iter().position(|&s| s == "check").unwrap();

    assert!(
      idle_idx < prepare_idx,
      "idle should run before prepare: {:?}",
      *phases
    );
    assert!(
      prepare_idx < check_idx,
      "prepare should run before check: {:?}",
      *phases
    );

    unsafe {
      uv_idle_stop(idle.as_mut_ptr());
      uv_prepare_stop(prepare.as_mut_ptr());
      uv_check_stop(check.as_mut_ptr());

      Rc::from_raw(order_idle);
      Rc::from_raw(order_prepare);
      Rc::from_raw(order_check);
    }
  })
  .await;
}

// ========== idle_start on already-active handle is no-op ==========

#[tokio::test(flavor = "current_thread")]
async fn idle_start_already_active_is_noop() {
  run_test(async |runtime, uv_loop| {
    let count = Rc::new(Cell::new(0u32));
    let count_ptr = Rc::into_raw(count.clone());

    unsafe extern "C" fn cb_a(handle: *mut uv_idle_t) {
      let c = unsafe { Rc::from_raw((*handle).data as *const Cell<u32>) };
      c.set(c.get() + 1);
      let _ = Rc::into_raw(c);
    }
    unsafe extern "C" fn cb_b(_handle: *mut uv_idle_t) {
      // This should never be called -- libuv ignores the new cb.
      panic!(
        "cb_b should not be called; uv_idle_start on active handle is a no-op"
      );
    }

    let mut idle = std::mem::MaybeUninit::<uv_idle_t>::uninit();
    let idle_ptr = idle.as_mut_ptr();
    unsafe {
      uv_idle_init(uv_loop, idle_ptr);
      (*idle_ptr).data = count_ptr as *mut c_void;
      uv_idle_start(idle_ptr, cb_a);
    }

    tick(runtime).await;
    assert!(count.get() >= 1);

    // Calling uv_idle_start on an already-active handle is a no-op in libuv.
    // The original callback (cb_a) should keep firing, NOT cb_b.
    let before = count.get();
    unsafe {
      uv_idle_start(idle_ptr, cb_b);
    }

    tick(runtime).await;
    // cb_a should still be firing (if cb_b fired, it would panic).
    assert!(count.get() > before, "original callback should keep firing");

    unsafe {
      uv_idle_stop(idle_ptr);
      Rc::from_raw(count_ptr);
    }
  })
  .await;
}

// ========== Idle stop is idempotent ==========

#[tokio::test(flavor = "current_thread")]
async fn idle_stop_when_not_active_is_noop() {
  run_test(async |_runtime, uv_loop| {
    let mut idle = std::mem::MaybeUninit::<uv_idle_t>::uninit();
    unsafe {
      uv_idle_init(uv_loop, idle.as_mut_ptr());
      // Stop without start should not crash.
      assert_ok(uv_idle_stop(idle.as_mut_ptr()));
    }
  })
  .await;
}

// ========== Event loop keeps running with alive handles ==========

#[tokio::test(flavor = "current_thread")]
async fn event_loop_pending_with_active_timer() {
  run_test(async |runtime, uv_loop| {
    unsafe extern "C" fn noop_cb(_: *mut uv_timer_t) {}

    let mut timer = std::mem::MaybeUninit::<uv_timer_t>::uninit();
    let timer_ptr = timer.as_mut_ptr();
    unsafe {
      uv_timer_init(uv_loop, timer_ptr);
      uv_timer_start(timer_ptr, noop_cb, 100_000, 0);
    }

    // With an active timer, poll_event_loop should return Pending.
    let result = poll_fn(|cx| {
      let poll = runtime.poll_event_loop(cx, PollEventLoopOptions::default());
      Poll::Ready(poll)
    })
    .await;

    assert!(result.is_pending(), "Should be pending with active timer");

    unsafe {
      uv_timer_stop(timer_ptr);
    }
  })
  .await;
}

// ========== Close on each handle type ==========

#[tokio::test(flavor = "current_thread")]
async fn close_idle_handle() {
  run_test(async |runtime, uv_loop| {
    let closed = Rc::new(Cell::new(false));
    let closed_ptr = Rc::into_raw(closed.clone());

    unsafe extern "C" fn close_cb(handle: *mut uv_handle_t) {
      let closed = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      closed.set(true);
      let _ = Rc::into_raw(closed);
    }

    unsafe extern "C" fn idle_cb(_: *mut uv_idle_t) {}

    let mut idle = std::mem::MaybeUninit::<uv_idle_t>::uninit();
    let idle_ptr = idle.as_mut_ptr();
    unsafe {
      uv_idle_init(uv_loop, idle_ptr);
      (*idle_ptr).data = closed_ptr as *mut c_void;
      uv_idle_start(idle_ptr, idle_cb);
      uv_close(idle_ptr as *mut uv_handle_t, Some(close_cb));
    }

    tick(runtime).await;
    assert!(closed.get());

    unsafe {
      Rc::from_raw(closed_ptr);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn close_prepare_handle() {
  run_test(async |runtime, uv_loop| {
    let closed = Rc::new(Cell::new(false));
    let closed_ptr = Rc::into_raw(closed.clone());

    unsafe extern "C" fn close_cb(handle: *mut uv_handle_t) {
      let closed = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      closed.set(true);
      let _ = Rc::into_raw(closed);
    }

    unsafe extern "C" fn prepare_cb(_: *mut uv_prepare_t) {}

    let mut prepare = std::mem::MaybeUninit::<uv_prepare_t>::uninit();
    let prepare_ptr = prepare.as_mut_ptr();
    unsafe {
      uv_prepare_init(uv_loop, prepare_ptr);
      (*prepare_ptr).data = closed_ptr as *mut c_void;
      uv_prepare_start(prepare_ptr, prepare_cb);
      uv_close(prepare_ptr as *mut uv_handle_t, Some(close_cb));
    }

    tick(runtime).await;
    assert!(closed.get());

    unsafe {
      Rc::from_raw(closed_ptr);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn close_check_handle() {
  run_test(async |runtime, uv_loop| {
    let closed = Rc::new(Cell::new(false));
    let closed_ptr = Rc::into_raw(closed.clone());

    unsafe extern "C" fn close_cb(handle: *mut uv_handle_t) {
      let closed = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      closed.set(true);
      let _ = Rc::into_raw(closed);
    }

    unsafe extern "C" fn check_cb(_: *mut uv_check_t) {}

    let mut check = std::mem::MaybeUninit::<uv_check_t>::uninit();
    let check_ptr = check.as_mut_ptr();
    unsafe {
      uv_check_init(uv_loop, check_ptr);
      (*check_ptr).data = closed_ptr as *mut c_void;
      uv_check_start(check_ptr, check_cb);
      uv_close(check_ptr as *mut uv_handle_t, Some(close_cb));
    }

    tick(runtime).await;
    assert!(closed.get());

    unsafe {
      Rc::from_raw(closed_ptr);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn close_tcp_handle() {
  run_test(async |runtime, uv_loop| {
    let closed = Rc::new(Cell::new(false));
    let closed_ptr = Rc::into_raw(closed.clone());

    unsafe extern "C" fn close_cb(handle: *mut uv_handle_t) {
      let closed = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      closed.set(true);
      let _ = Rc::into_raw(closed);
    }

    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      (*tcp_ptr).data = closed_ptr as *mut c_void;
      uv_close(tcp_ptr as *mut uv_handle_t, Some(close_cb));
    }

    tick(runtime).await;
    assert!(closed.get());

    unsafe {
      Rc::from_raw(closed_ptr);
    }
  })
  .await;
}

// ========== TCP getsockname / getpeername edge cases ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_getsockname_no_bind_returns_einval() {
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      let status = uv_tcp_getsockname(
        tcp_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      assert_eq!(status, UV_EINVAL);
    }
  })
  .await;
}

#[tokio::test(flavor = "current_thread")]
async fn tcp_getpeername_no_stream_returns_enotconn() {
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      let status = uv_tcp_getpeername(
        tcp_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      assert_eq!(status, UV_ENOTCONN);
    }
  })
  .await;
}

// ========== TCP shutdown drains write queue first ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_shutdown_waits_for_write_queue_to_drain() {
  run_test(async |runtime, uv_loop| {
    use std::cell::RefCell;

    // Track ordering of callbacks.
    let order = Rc::new(RefCell::new(Vec::<&'static str>::new()));

    // --- Server: bind + listen ---
    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();

    unsafe extern "C" fn on_connection(_: *mut uv_stream_t, _: i32) {}

    let server_port: u16;
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);

      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());

      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));

      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        128,
        Some(on_connection),
      ));

      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      server_port = u16::from_be(name.assume_init_ref().sin_port);
    }

    // --- Client: connect ---
    let connected = Rc::new(Cell::new(false));
    let connected_ptr = Rc::into_raw(connected.clone());

    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      assert_eq!(status, 0);
      let connected = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      connected.set(true);
      let _ = Rc::into_raw(connected);
    }

    let mut client = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let client_ptr = client.as_mut_ptr();
    let mut connect_req = std::mem::MaybeUninit::<uv_connect_t>::uninit();
    let connect_req_ptr = connect_req.as_mut_ptr();

    unsafe {
      uv_tcp_init(uv_loop, client_ptr);
      (*connect_req_ptr).data = connected_ptr as *mut c_void;

      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), server_port as i32, addr.as_mut_ptr());

      assert_ok(uv_tcp_connect(
        connect_req_ptr,
        client_ptr,
        addr.as_ptr() as *const c_void,
        Some(on_connect),
      ));
    }

    // Poll until connected.
    for _ in 0..100 {
      tick(runtime).await;
      if connected.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }
    assert!(connected.get(), "Client should have connected");

    // --- Accept on server side ---
    let mut accepted = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let accepted_ptr = accepted.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, accepted_ptr);
    }
    tick(runtime).await;
    unsafe {
      assert_ok(uv_accept(
        server_ptr as *mut uv_stream_t,
        accepted_ptr as *mut uv_stream_t,
      ));
    }

    // Start reading on accepted socket so the client's writes can drain.
    unsafe extern "C" fn alloc_cb(
      _: *mut uv_handle_t,
      size: usize,
      buf: *mut uv_buf_t,
    ) {
      let mut v = Vec::<u8>::with_capacity(size);
      unsafe {
        (*buf).base = v.as_mut_ptr().cast();
        (*buf).len = size;
      }
      std::mem::forget(v);
    }
    unsafe extern "C" fn drain_read_cb(
      _: *mut uv_stream_t,
      _nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        if !(*buf).base.is_null() && (*buf).len > 0 {
          drop(Vec::<u8>::from_raw_parts((*buf).base.cast(), 0, (*buf).len));
        }
      }
    }
    unsafe {
      uv_read_start(
        accepted_ptr as *mut uv_stream_t,
        Some(alloc_cb),
        Some(drain_read_cb),
      );
    }

    // --- Write large buffer + immediate shutdown ---
    let order_write = Rc::into_raw(order.clone());
    let order_shutdown = Rc::into_raw(order.clone());

    unsafe extern "C" fn write_cb(req: *mut uv_write_t, status: i32) {
      assert_eq!(status, 0);
      let order = unsafe {
        Rc::from_raw((*req).data as *const RefCell<Vec<&'static str>>)
      };
      order.borrow_mut().push("write");
      let _ = Rc::into_raw(order);
    }

    unsafe extern "C" fn shutdown_cb(req: *mut uv_shutdown_t, _status: i32) {
      let order = unsafe {
        Rc::from_raw((*req).data as *const RefCell<Vec<&'static str>>)
      };
      order.borrow_mut().push("shutdown");
      let _ = Rc::into_raw(order);
    }

    // 2 MB – large enough to exceed kernel TCP buffers, ensuring
    // the write is partially queued when uv_shutdown is called.
    let write_data = vec![0x42u8; 2 * 1024 * 1024];
    let mut write_req = std::mem::MaybeUninit::<uv_write_t>::uninit();
    let write_req_ptr = write_req.as_mut_ptr();
    let mut shutdown_req = std::mem::MaybeUninit::<uv_shutdown_t>::uninit();
    let shutdown_req_ptr = shutdown_req.as_mut_ptr();

    unsafe {
      (*write_req_ptr).data = order_write as *mut c_void;
      (*shutdown_req_ptr).data = order_shutdown as *mut c_void;

      let buf = uv_buf_t {
        base: write_data.as_ptr() as *mut _,
        len: write_data.len(),
      };

      assert_ok(uv_write(
        write_req_ptr,
        client_ptr as *mut uv_stream_t,
        &buf,
        1,
        Some(write_cb),
      ));

      // Shutdown while writes are (likely) still queued.
      assert_ok(uv_shutdown(
        shutdown_req_ptr,
        client_ptr as *mut uv_stream_t,
        Some(shutdown_cb),
      ));
    }

    // Tick until both callbacks fire.
    for _ in 0..2000 {
      tick(runtime).await;
      if order.borrow().len() >= 2 {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }

    {
      let phases = order.borrow();
      assert!(
        phases.len() >= 2,
        "Expected both write and shutdown callbacks, got {:?}",
        *phases
      );

      let write_idx = phases
        .iter()
        .position(|&s| s == "write")
        .expect("write cb should have fired");
      let shutdown_idx = phases
        .iter()
        .position(|&s| s == "shutdown")
        .expect("shutdown cb should have fired");
      assert!(
        write_idx < shutdown_idx,
        "write should complete before shutdown: {:?}",
        *phases
      );
    }

    // Clean up.
    unsafe {
      uv_close(client_ptr as *mut uv_handle_t, None);
      uv_close(server_ptr as *mut uv_handle_t, None);
      uv_close(accepted_ptr as *mut uv_handle_t, None);
      Rc::from_raw(connected_ptr);
      Rc::from_raw(order_write);
      Rc::from_raw(order_shutdown);
    }
    tick(runtime).await;
  })
  .await;
}

// ========== TCP shutdown without stream ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_shutdown_no_stream() {
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    let mut req = std::mem::MaybeUninit::<uv_shutdown_t>::uninit();
    let req_ptr = req.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      // uv_shutdown returns UV_ENOTCONN when no stream is attached
      // (matching libuv which returns error code, not callback).
      let status = uv_shutdown(req_ptr, tcp_ptr as *mut uv_stream_t, None);
      assert_eq!(status, UV_ENOTCONN);
    }
  })
  .await;
}

// ========== Deferred bind error: EADDRINUSE reported at listen ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_bind_eaddrinuse_deferred_to_listen() {
  run_test(async |_runtime, uv_loop| {
    // Server A: bind + listen to get a real port.
    let mut server_a = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_a_ptr = server_a.as_mut_ptr();

    unsafe extern "C" fn noop_conn(_: *mut uv_stream_t, _: i32) {}

    let port: u16;
    unsafe {
      uv_tcp_init(uv_loop, server_a_ptr);
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());
      assert_ok(uv_tcp_bind(
        server_a_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));
      assert_ok(uv_listen(
        server_a_ptr as *mut uv_stream_t,
        128,
        Some(noop_conn),
      ));

      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_a_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      port = u16::from_be(name.assume_init_ref().sin_port);
    }

    // Server B: bind to same port — bind returns 0 (deferred),
    // but listen should report EADDRINUSE.
    let mut server_b = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_b_ptr = server_b.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, server_b_ptr);
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), port as i32, addr.as_mut_ptr());
      let bind_status =
        uv_tcp_bind(server_b_ptr, addr.as_ptr() as *const c_void, 0, 0);
      assert_eq!(bind_status, 0, "bind should defer the error");

      let listen_status =
        uv_listen(server_b_ptr as *mut uv_stream_t, 128, Some(noop_conn));
      assert_eq!(
        listen_status, UV_EADDRINUSE,
        "listen should report the deferred EADDRINUSE"
      );

      uv_close(server_a_ptr as *mut uv_handle_t, None);
      uv_close(server_b_ptr as *mut uv_handle_t, None);
    }
  })
  .await;
}

// ========== TCP connect returns UV_EALREADY on duplicate ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_connect_returns_ealready() {
  run_test(async |_runtime, uv_loop| {
    // Set up a server to connect to.
    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();

    unsafe extern "C" fn noop_conn(_: *mut uv_stream_t, _: i32) {}
    unsafe extern "C" fn noop_connect(_: *mut uv_connect_t, _: i32) {}

    let port: u16;
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());
      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));
      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        128,
        Some(noop_conn),
      ));
      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      port = u16::from_be(name.assume_init_ref().sin_port);
    }

    // Client: connect, then try to connect again.
    let mut client = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let client_ptr = client.as_mut_ptr();
    let mut req1 = std::mem::MaybeUninit::<uv_connect_t>::uninit();
    let mut req2 = std::mem::MaybeUninit::<uv_connect_t>::uninit();
    unsafe {
      uv_tcp_init(uv_loop, client_ptr);
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), port as i32, addr.as_mut_ptr());

      assert_ok(uv_tcp_connect(
        req1.as_mut_ptr(),
        client_ptr,
        addr.as_ptr() as *const c_void,
        Some(noop_connect),
      ));

      let status = uv_tcp_connect(
        req2.as_mut_ptr(),
        client_ptr,
        addr.as_ptr() as *const c_void,
        Some(noop_connect),
      );
      assert_eq!(status, UV_EALREADY);

      uv_close(client_ptr as *mut uv_handle_t, None);
      uv_close(server_ptr as *mut uv_handle_t, None);
    }
  })
  .await;
}

// ========== TCP shutdown returns UV_EALREADY on duplicate ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_shutdown_returns_ealready() {
  run_test(async |runtime, uv_loop| {
    // Server
    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();
    unsafe extern "C" fn noop_conn(_: *mut uv_stream_t, _: i32) {}

    let port: u16;
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());
      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));
      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        128,
        Some(noop_conn),
      ));
      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      port = u16::from_be(name.assume_init_ref().sin_port);
    }

    // Client: connect, wait for connection, then double-shutdown.
    let connected = Rc::new(Cell::new(false));
    let connected_ptr = Rc::into_raw(connected.clone());

    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      assert_eq!(status, 0);
      let c = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      c.set(true);
      let _ = Rc::into_raw(c);
    }

    let mut client = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let client_ptr = client.as_mut_ptr();
    let mut connect_req = std::mem::MaybeUninit::<uv_connect_t>::uninit();
    unsafe {
      uv_tcp_init(uv_loop, client_ptr);
      (*connect_req.as_mut_ptr()).data = connected_ptr as *mut c_void;
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), port as i32, addr.as_mut_ptr());
      assert_ok(uv_tcp_connect(
        connect_req.as_mut_ptr(),
        client_ptr,
        addr.as_ptr() as *const c_void,
        Some(on_connect),
      ));
    }

    // Poll until connected.
    for _ in 0..100 {
      tick(runtime).await;
      if connected.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }
    assert!(connected.get(), "client should be connected");

    // First shutdown succeeds, second returns EALREADY.
    let mut req1 = std::mem::MaybeUninit::<uv_shutdown_t>::uninit();
    let mut req2 = std::mem::MaybeUninit::<uv_shutdown_t>::uninit();
    unsafe {
      assert_ok(uv_shutdown(
        req1.as_mut_ptr(),
        client_ptr as *mut uv_stream_t,
        None,
      ));
      let status =
        uv_shutdown(req2.as_mut_ptr(), client_ptr as *mut uv_stream_t, None);
      assert_eq!(status, UV_EALREADY);

      uv_close(client_ptr as *mut uv_handle_t, None);
      uv_close(server_ptr as *mut uv_handle_t, None);
    }
    // Clean up Rc leak.
    unsafe { drop(Rc::from_raw(connected_ptr)) };
  })
  .await;
}

// ========== read_start on closing handle returns UV_EINVAL ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_read_start_on_closing_handle() {
  run_test(async |_runtime, uv_loop| {
    unsafe extern "C" fn noop_alloc(
      _: *mut uv_handle_t,
      _: usize,
      _: *mut uv_buf_t,
    ) {
    }
    unsafe extern "C" fn noop_read(
      _: *mut uv_stream_t,
      _: isize,
      _: *const uv_buf_t,
    ) {
    }

    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      uv_close(tcp_ptr as *mut uv_handle_t, None);

      let status = uv_read_start(
        tcp_ptr as *mut uv_stream_t,
        Some(noop_alloc),
        Some(noop_read),
      );
      assert_eq!(status, UV_EINVAL);
    }
  })
  .await;
}

// ========== shutdown on closing handle returns UV_ENOTCONN ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_shutdown_on_closing_handle() {
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    let mut req = std::mem::MaybeUninit::<uv_shutdown_t>::uninit();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      uv_close(tcp_ptr as *mut uv_handle_t, None);

      let status =
        uv_shutdown(req.as_mut_ptr(), tcp_ptr as *mut uv_stream_t, None);
      assert_eq!(status, UV_ENOTCONN);
    }
  })
  .await;
}

// ========== getsockname works after bind, before listen ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_getsockname_after_bind_before_listen() {
  run_test(async |_runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());
      assert_ok(uv_tcp_bind(tcp_ptr, addr.as_ptr() as *const c_void, 0, 0));

      // getsockname should resolve the ephemeral port from the
      // pre-created socket, even before listen/connect.
      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      assert_ok(uv_tcp_getsockname(
        tcp_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      ));
      let port = u16::from_be(name.assume_init_ref().sin_port);
      assert!(port > 0, "Expected OS-assigned port > 0, got {port}");

      uv_close(tcp_ptr as *mut uv_handle_t, None);
    }
  })
  .await;
}

// ========== close cancels pending writes with UV_ECANCELED ==========

#[tokio::test(flavor = "current_thread")]
async fn tcp_close_cancels_pending_writes() {
  run_test(async |runtime, uv_loop| {
    // Server
    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();
    unsafe extern "C" fn noop_conn(_: *mut uv_stream_t, _: i32) {}

    let port: u16;
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());
      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));
      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        128,
        Some(noop_conn),
      ));
      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      port = u16::from_be(name.assume_init_ref().sin_port);
    }

    // Client: connect, write, then close — write should be canceled.
    let connected = Rc::new(Cell::new(false));
    let connected_ptr = Rc::into_raw(connected.clone());

    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      assert_eq!(status, 0);
      let c = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      c.set(true);
      let _ = Rc::into_raw(c);
    }

    let mut client = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let client_ptr = client.as_mut_ptr();
    let mut connect_req = std::mem::MaybeUninit::<uv_connect_t>::uninit();
    unsafe {
      uv_tcp_init(uv_loop, client_ptr);
      (*connect_req.as_mut_ptr()).data = connected_ptr as *mut c_void;
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), port as i32, addr.as_mut_ptr());
      assert_ok(uv_tcp_connect(
        connect_req.as_mut_ptr(),
        client_ptr,
        addr.as_ptr() as *const c_void,
        Some(on_connect),
      ));
    }

    for _ in 0..100 {
      tick(runtime).await;
      if connected.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }
    assert!(connected.get(), "client should be connected");

    // Queue a write, then immediately close.
    let write_status = Rc::new(Cell::new(None::<i32>));
    let write_status_ptr = Rc::into_raw(write_status.clone());

    unsafe extern "C" fn on_write(req: *mut uv_write_t, status: i32) {
      let s = unsafe { Rc::from_raw((*req).data as *const Cell<Option<i32>>) };
      s.set(Some(status));
      let _ = Rc::into_raw(s);
    }

    let mut write_req = std::mem::MaybeUninit::<uv_write_t>::uninit();
    let msg = b"hello";
    unsafe {
      (*write_req.as_mut_ptr()).data = write_status_ptr as *mut c_void;
      let buf = uv_buf_t {
        base: msg.as_ptr() as *mut c_char,
        len: msg.len(),
      };
      assert_ok(uv_write(
        write_req.as_mut_ptr(),
        client_ptr as *mut uv_stream_t,
        &buf,
        1,
        Some(on_write),
      ));

      // Close immediately — should cancel pending write.
      uv_close(client_ptr as *mut uv_handle_t, None);
    }

    // Tick to let close cleanup fire.
    for _ in 0..5 {
      tick(runtime).await;
    }

    assert_eq!(
      write_status.get(),
      Some(UV_ECANCELED),
      "write callback should fire with UV_ECANCELED on close"
    );

    unsafe {
      uv_close(server_ptr as *mut uv_handle_t, None);
      drop(Rc::from_raw(connected_ptr));
      drop(Rc::from_raw(write_status_ptr));
    }
  })
  .await;
}

// ========== TTY tests ==========

/// Helper: create a PTY pair and return (master_fd, slave_fd).
/// The slave fd is a real TTY that `isatty()` returns true for.
#[cfg(unix)]
unsafe fn open_pty_pair() -> (i32, i32) {
  unsafe {
    let fdm = libc::posix_openpt(libc::O_RDWR | libc::O_NOCTTY);
    assert!(fdm >= 0, "posix_openpt failed");
    assert_eq!(libc::grantpt(fdm), 0, "grantpt failed");
    assert_eq!(libc::unlockpt(fdm), 0, "unlockpt failed");
    let slave_name = libc::ptsname(fdm);
    assert!(!slave_name.is_null(), "ptsname failed");
    let fds = libc::open(slave_name, libc::O_RDWR | libc::O_NOCTTY);
    assert!(fds >= 0, "open(ptsname) failed");
    (fdm, fds)
  }
}

/// RAII guard to close a file descriptor.
#[cfg(unix)]
struct FdGuard(i32);
#[cfg(unix)]
impl Drop for FdGuard {
  fn drop(&mut self) {
    unsafe { libc::close(self.0) };
  }
}

#[cfg(unix)]
unsafe fn set_errno(val: i32) {
  #[cfg(target_os = "macos")]
  unsafe {
    *libc::__error() = val;
  }
  #[cfg(target_os = "linux")]
  unsafe {
    *libc::__errno_location() = val;
  }
}

#[cfg(unix)]
fn get_errno() -> i32 {
  std::io::Error::last_os_error()
    .raw_os_error()
    .unwrap_or_default()
}

#[cfg(unix)]
fn assert_fd_closed(fd: i32) {
  unsafe {
    set_errno(0);
    assert_eq!(libc::fcntl(fd, libc::F_GETFD), -1);
  }
  assert_eq!(get_errno(), libc::EBADF);
}

#[cfg(unix)]
#[allow(
  clippy::disallowed_methods,
  reason = "uv_compat tests require real Unix socket paths"
)]
fn pipe_test_socket_path(name: &str) -> std::path::PathBuf {
  static NEXT_ID: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);
  let id = NEXT_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
  std::env::temp_dir()
    .join(format!("deno-uv-{name}-{}-{id}.sock", std::process::id()))
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_init_sets_fields() {
  run_test(async |_runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
      let tty = tty.assume_init_ref();
      assert_eq!(tty.r#type, uv_handle_type::UV_TTY);
      assert_eq!(tty.loop_, uv_loop);
      assert!(tty.data.is_null());
      assert_eq!(tty.mode, uv_tty_mode_t::UV_TTY_MODE_NORMAL);
      // uv_tty_init reopens slave fds so internal_fd may differ from the
      // original fd.
      assert!(tty.internal_fd >= 0);
      assert!(tty.internal_reactor.is_some());

      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(_runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_init_rejects_non_tty() {
  run_test(async |_runtime, uv_loop| {
    // A regular file fd should be rejected (UV_FILE -> UV_EINVAL).
    let path = c"/dev/null";
    let fd = unsafe { libc::open(path.as_ptr(), libc::O_RDONLY) };
    assert!(fd >= 0);
    let _guard = FdGuard(fd);

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    unsafe {
      let status = uv_tty_init(uv_loop, tty.as_mut_ptr(), fd, 0);
      assert_eq!(status, UV_EINVAL);
    }
  })
  .await;
}

// Regression test for https://github.com/denoland/deno/issues/32802
// On macOS, /dev/tty is a kqueue-incompatible device. uv_tty_init must
// succeed via the select(2) fallback rather than returning EINVAL.
// We also do a write through the handle to verify the fallback I/O path.
#[cfg(target_os = "macos")]
#[tokio::test(flavor = "current_thread")]
async fn tty_init_dev_tty_select_fallback() {
  run_test(async |runtime, uv_loop| {
    // Open /dev/tty directly — this produces an fd that kqueue rejects.
    let fd = unsafe { libc::open(c"/dev/tty".as_ptr(), libc::O_RDWR) };
    if fd < 0 {
      // No controlling terminal (e.g., CI without a PTY). Skip.
      return;
    }
    let _fd_guard = FdGuard(fd);

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      // This is the core assertion: init must succeed, not EINVAL.
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fd, 0));
    }

    // Verify the select fallback was used.
    unsafe {
      let tty_ref = tty.assume_init_ref();
      assert!(tty_ref.internal_reactor.is_some());
      assert!(matches!(
        tty_ref.internal_reactor,
        Some(tty::TtyReactor::SelectFallback(_))
      ));
    }

    // Write through the handle to exercise the fallback I/O path.
    let write_done = Rc::new(Cell::new(false));
    let write_done_ptr = Rc::into_raw(write_done.clone());

    unsafe extern "C" fn write_cb(req: *mut uv_write_t, status: i32) {
      assert_eq!(status, 0);
      let done = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      done.set(true);
      let _ = Rc::into_raw(done);
    }

    let payload = b"\n";
    let mut write_req = std::mem::MaybeUninit::<uv_write_t>::uninit();
    let write_req_ptr = write_req.as_mut_ptr();
    unsafe {
      (*write_req_ptr).data = write_done_ptr as *mut c_void;
      let buf = uv_buf_t {
        base: payload.as_ptr() as *mut _,
        len: payload.len(),
      };
      assert_ok(uv_write(
        write_req_ptr,
        tty_ptr as *mut uv_stream_t,
        &buf,
        1,
        Some(write_cb),
      ));
    }

    // Tick until write completes.
    for _ in 0..50 {
      tick(runtime).await;
      if write_done.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    assert!(write_done.get(), "write callback should have fired");

    // Also verify read_start doesn't panic. We can't easily feed data
    // to /dev/tty from a test, so just start and immediately stop.
    unsafe extern "C" fn alloc_cb(
      _: *mut uv_handle_t,
      size: usize,
      buf: *mut uv_buf_t,
    ) {
      let mut v = Vec::<u8>::with_capacity(size);
      unsafe {
        (*buf).base = v.as_mut_ptr().cast();
        (*buf).len = size;
      }
      std::mem::forget(v);
    }

    unsafe extern "C" fn read_cb(
      _handle: *mut uv_stream_t,
      _nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        if !(*buf).base.is_null() && (*buf).len > 0 {
          drop(Vec::<u8>::from_raw_parts((*buf).base.cast(), 0, (*buf).len));
        }
      }
    }

    unsafe {
      assert_ok(uv_read_start(
        tty_ptr as *mut uv_stream_t,
        Some(alloc_cb),
        Some(read_cb),
      ));
    }

    // One tick to register interest.
    tick(runtime).await;

    // Stop reading and clean up.
    unsafe {
      uv_read_stop(tty_ptr as *mut uv_stream_t);
      uv_close(tty_ptr as *mut uv_handle_t, None);
      Rc::from_raw(write_done_ptr);
    }
    tick(runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_get_winsize() {
  run_test(async |_runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);

    // Set a known window size on the master side.
    unsafe {
      let ws = libc::winsize {
        ws_row: 42,
        ws_col: 120,
        ws_xpixel: 0,
        ws_ypixel: 0,
      };
      assert_eq!(libc::ioctl(fdm, libc::TIOCSWINSZ, &ws), 0);
    }

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));

      let mut width: i32 = 0;
      let mut height: i32 = 0;
      assert_ok(uv_tty_get_winsize(tty_ptr, &mut width, &mut height));
      assert_eq!(width, 120);
      assert_eq!(height, 42);

      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(_runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_set_mode_raw_and_back() {
  run_test(async |_runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));

      // Normal -> Raw
      assert_ok(uv_tty_set_mode(tty_ptr, uv_tty_mode_t::UV_TTY_MODE_RAW));
      assert_eq!((*tty_ptr).mode, uv_tty_mode_t::UV_TTY_MODE_RAW);

      // Idempotent: setting same mode again is ok.
      assert_ok(uv_tty_set_mode(tty_ptr, uv_tty_mode_t::UV_TTY_MODE_RAW));

      // Back to normal.
      assert_ok(uv_tty_set_mode(tty_ptr, uv_tty_mode_t::UV_TTY_MODE_NORMAL));
      assert_eq!((*tty_ptr).mode, uv_tty_mode_t::UV_TTY_MODE_NORMAL);

      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(_runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_set_mode_io() {
  run_test(async |_runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));

      assert_ok(uv_tty_set_mode(tty_ptr, uv_tty_mode_t::UV_TTY_MODE_IO));
      assert_eq!((*tty_ptr).mode, uv_tty_mode_t::UV_TTY_MODE_IO);

      // Back to normal.
      assert_ok(uv_tty_set_mode(tty_ptr, uv_tty_mode_t::UV_TTY_MODE_NORMAL));

      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(_runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_write_and_read_through_pty() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };

    // Put slave in raw mode so writes pass through without line buffering
    // or echo processing getting in the way.
    unsafe {
      let mut term: libc::termios = std::mem::zeroed();
      libc::tcgetattr(fds, &mut term);
      libc::cfmakeraw(&mut term);
      libc::tcsetattr(fds, libc::TCSANOW, &term);
    }

    // Set master non-blocking for reading.
    unsafe {
      let flags = libc::fcntl(fdm, libc::F_GETFL);
      libc::fcntl(fdm, libc::F_SETFL, flags | libc::O_NONBLOCK);
    }

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
    }

    // Write "hello" through the TTY handle.
    let write_done = Rc::new(Cell::new(false));
    let write_done_ptr = Rc::into_raw(write_done.clone());

    unsafe extern "C" fn write_cb(req: *mut uv_write_t, status: i32) {
      assert_eq!(status, 0);
      let done = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      done.set(true);
      let _ = Rc::into_raw(done);
    }

    let payload = b"hello";
    let mut write_req = std::mem::MaybeUninit::<uv_write_t>::uninit();
    let write_req_ptr = write_req.as_mut_ptr();
    unsafe {
      (*write_req_ptr).data = write_done_ptr as *mut c_void;
      let buf = uv_buf_t {
        base: payload.as_ptr() as *mut _,
        len: payload.len(),
      };
      assert_ok(uv_write(
        write_req_ptr,
        tty_ptr as *mut uv_stream_t,
        &buf,
        1,
        Some(write_cb),
      ));
    }

    // Tick until write completes.
    for _ in 0..50 {
      tick(runtime).await;
      if write_done.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }
    assert!(write_done.get(), "write callback should have fired");

    // Read from master fd — data written to the slave should appear here.
    let mut buf = [0u8; 64];
    let n = unsafe { libc::read(fdm, buf.as_mut_ptr() as *mut _, buf.len()) };
    assert!(n > 0, "Expected data on master fd, got {n}");
    assert_eq!(&buf[..n as usize], b"hello");

    // Clean up.
    unsafe {
      uv_close(tty_ptr as *mut uv_handle_t, None);
      Rc::from_raw(write_done_ptr);
      libc::close(fdm);
    }
    tick(runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_read_from_pty() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };

    // Put slave in raw mode.
    unsafe {
      let mut term: libc::termios = std::mem::zeroed();
      libc::tcgetattr(fds, &mut term);
      libc::cfmakeraw(&mut term);
      libc::tcsetattr(fds, libc::TCSANOW, &term);
    }

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
    }

    let received = Rc::new(Cell::new(Vec::<u8>::new()));
    let received_ptr = Rc::into_raw(received.clone());

    unsafe extern "C" fn alloc_cb(
      _: *mut uv_handle_t,
      size: usize,
      buf: *mut uv_buf_t,
    ) {
      let mut v = Vec::<u8>::with_capacity(size);
      unsafe {
        (*buf).base = v.as_mut_ptr().cast();
        (*buf).len = size;
      }
      std::mem::forget(v);
    }

    unsafe extern "C" fn read_cb(
      handle: *mut uv_stream_t,
      nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        let tty = handle as *const uv_tty_t;
        let received = Rc::from_raw((*tty).data as *const Cell<Vec<u8>>);
        if nread > 0 {
          let data = std::slice::from_raw_parts(
            (*buf).base as *const u8,
            nread as usize,
          );
          let mut v = received.take();
          v.extend_from_slice(data);
          received.set(v);
        }
        let _ = Rc::into_raw(received);

        // Free the alloc'd buffer.
        if !(*buf).base.is_null() && (*buf).len > 0 {
          drop(Vec::<u8>::from_raw_parts((*buf).base.cast(), 0, (*buf).len));
        }
      }
    }

    unsafe {
      (*tty_ptr).data = received_ptr as *mut c_void;
      assert_ok(uv_read_start(
        tty_ptr as *mut uv_stream_t,
        Some(alloc_cb),
        Some(read_cb),
      ));
    }

    // Write to the master fd — it should arrive at the slave's read callback.
    unsafe {
      libc::write(fdm, b"world".as_ptr() as *const _, 5);
    }

    // Tick until data is received.
    for _ in 0..100 {
      tick(runtime).await;
      let snapshot = received.take();
      let done = !snapshot.is_empty();
      received.set(snapshot); // put it back
      if done {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }

    let data = received.take();
    assert!(
      !data.is_empty(),
      "Expected to receive data from master write"
    );
    // The data might include terminal processing, but should contain "world".
    let s = String::from_utf8_lossy(&data);
    assert!(
      s.contains("world"),
      "Expected 'world' in received data, got: {s:?}"
    );

    // Clean up.
    unsafe {
      uv_close(tty_ptr as *mut uv_handle_t, None);
      Rc::from_raw(received_ptr);
      libc::close(fdm);
    }
    tick(runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_close_fires_callback() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);

    let closed = Rc::new(Cell::new(false));
    let closed_ptr = Rc::into_raw(closed.clone());

    unsafe extern "C" fn close_cb(handle: *mut uv_handle_t) {
      let closed = unsafe { Rc::from_raw((*handle).data as *const Cell<bool>) };
      closed.set(true);
      let _ = Rc::into_raw(closed);
    }

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
      (*tty_ptr).data = closed_ptr as *mut c_void;
      uv_close(tty_ptr as *mut uv_handle_t, Some(close_cb));
    }

    tick(runtime).await;
    assert!(closed.get());

    unsafe {
      Rc::from_raw(closed_ptr);
    }
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_shutdown_fires_callback() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);

    let shutdown_done = Rc::new(Cell::new(false));
    let shutdown_done_ptr = Rc::into_raw(shutdown_done.clone());

    unsafe extern "C" fn shutdown_cb(req: *mut uv_shutdown_t, status: i32) {
      assert_eq!(status, 0);
      let done = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      done.set(true);
      let _ = Rc::into_raw(done);
    }

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    let mut req = std::mem::MaybeUninit::<uv_shutdown_t>::uninit();
    let req_ptr = req.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
      (*req_ptr).data = shutdown_done_ptr as *mut c_void;
      assert_ok(uv_shutdown(
        req_ptr,
        tty_ptr as *mut uv_stream_t,
        Some(shutdown_cb),
      ));
    }

    for _ in 0..50 {
      tick(runtime).await;
      if shutdown_done.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }
    assert!(shutdown_done.get(), "shutdown callback should have fired");

    unsafe {
      uv_close(tty_ptr as *mut uv_handle_t, None);
      Rc::from_raw(shutdown_done_ptr);
    }
    tick(runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[test]
fn tty_guess_handle_detects_pty() {
  let (fdm, fds) = unsafe { open_pty_pair() };
  let _fdm_guard = FdGuard(fdm);
  let _fds_guard = FdGuard(fds);

  assert_eq!(uv_guess_handle(fds), uv_handle_type::UV_TTY);
  // A pipe fd should be detected as UV_NAMED_PIPE.
  let mut pipe_fds = [0i32; 2];
  unsafe { libc::pipe(pipe_fds.as_mut_ptr()) };
  let _r = FdGuard(pipe_fds[0]);
  let _w = FdGuard(pipe_fds[1]);
  assert_eq!(uv_guess_handle(pipe_fds[0]), uv_handle_type::UV_NAMED_PIPE);
  // A regular file should be UV_FILE.
  let file_fd = unsafe { libc::open(c"/dev/null".as_ptr(), libc::O_RDONLY) };
  assert!(file_fd >= 0);
  let _f = FdGuard(file_fd);
  assert_eq!(uv_guess_handle(file_fd), uv_handle_type::UV_FILE);
}

#[test]
fn new_tty_constructor() {
  let tty = new_tty();
  assert_eq!(tty.r#type, uv_handle_type::UV_TTY);
  assert!(tty.data.is_null());
  assert!(tty.loop_.is_null());
  assert_eq!(tty.mode, uv_tty_mode_t::UV_TTY_MODE_NORMAL);
}

#[cfg(unix)]
#[test]
fn tty_reset_mode_when_no_tty_modified() {
  // Should succeed (no-op) when no TTY has entered raw mode.
  assert_ok(uv_tty_reset_mode());
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_reset_mode_restores_termios() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);

    // Capture the original termios before any mode changes.
    let mut orig_termios: libc::termios = unsafe { std::mem::zeroed() };
    assert_eq!(unsafe { libc::tcgetattr(fds, &mut orig_termios) }, 0);

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));

      // Enter raw mode — this should save original termios globally.
      assert_ok(uv_tty_set_mode(tty_ptr, uv_tty_mode_t::UV_TTY_MODE_RAW));

      // Verify terminal is actually in raw mode (ECHO should be off).
      let mut raw_termios: libc::termios = std::mem::zeroed();
      assert_eq!(libc::tcgetattr(fds, &mut raw_termios), 0);
      assert_eq!(
        raw_termios.c_lflag & libc::ECHO,
        0,
        "ECHO should be off in raw mode"
      );

      // Reset via the global reset function.
      assert_ok(uv_tty_reset_mode());

      // Verify termios is restored to original.
      let mut after_termios: libc::termios = std::mem::zeroed();
      assert_eq!(libc::tcgetattr(fds, &mut after_termios), 0);
      assert_eq!(
        after_termios.c_lflag & libc::ECHO,
        orig_termios.c_lflag & libc::ECHO,
        "ECHO flag should be restored after reset_mode"
      );
      assert_eq!(
        after_termios.c_lflag & libc::ICANON,
        orig_termios.c_lflag & libc::ICANON,
        "ICANON flag should be restored after reset_mode"
      );

      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_reset_mode_preserves_errno() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
      assert_ok(uv_tty_set_mode(tty_ptr, uv_tty_mode_t::UV_TTY_MODE_RAW));

      // Set errno to a known sentinel value.
      set_errno(42);

      // reset_mode should preserve errno.
      assert_ok(uv_tty_reset_mode());

      assert_eq!(get_errno(), 42, "uv_tty_reset_mode should preserve errno");

      // Clean up errno.
      set_errno(0);

      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

#[cfg(unix)]
#[test]
fn tty_guess_handle_negative_fd() {
  assert_eq!(uv_guess_handle(-1), uv_handle_type::UV_UNKNOWN_HANDLE);
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_read_stop() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };

    // Put slave in raw mode.
    unsafe {
      let mut term: libc::termios = std::mem::zeroed();
      libc::tcgetattr(fds, &mut term);
      libc::cfmakeraw(&mut term);
      libc::tcsetattr(fds, libc::TCSANOW, &term);
    }

    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
    }

    unsafe extern "C" fn alloc_cb(
      _: *mut uv_handle_t,
      size: usize,
      buf: *mut uv_buf_t,
    ) {
      let mut v = Vec::<u8>::with_capacity(size);
      unsafe {
        (*buf).base = v.as_mut_ptr().cast();
        (*buf).len = size;
      }
      std::mem::forget(v);
    }

    unsafe extern "C" fn read_cb(
      _handle: *mut uv_stream_t,
      _nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        if !(*buf).base.is_null() && (*buf).len > 0 {
          drop(Vec::<u8>::from_raw_parts((*buf).base.cast(), 0, (*buf).len));
        }
      }
    }

    // Start then immediately stop reads.
    unsafe {
      assert_ok(uv_read_start(
        tty_ptr as *mut uv_stream_t,
        Some(alloc_cb),
        Some(read_cb),
      ));
      assert!((*tty_ptr).internal_reading);

      assert_ok(uv_read_stop(tty_ptr as *mut uv_stream_t));
      assert!(!(*tty_ptr).internal_reading);
    }

    // Write to master — should NOT trigger read callback since reads are stopped.
    unsafe {
      libc::write(fdm, b"nope".as_ptr() as *const _, 4);
    }
    tick(runtime).await;

    unsafe {
      uv_close(tty_ptr as *mut uv_handle_t, None);
      libc::close(fdm);
    }
    tick(runtime).await;
  })
  .await;
}

// ========== Regression: uv_write must not fire callbacks synchronously ==========

/// Regression test for https://github.com/denoland/deno/issues/32891
///
/// uv_write must never fire the write callback synchronously. Doing so causes
/// re-entrancy panics when callers (e.g. StreamWrap ops) hold an OpState borrow
/// during the call to uv_write. This test verifies that the callback is deferred
/// to the event loop (poll_tcp_handle/run_io) rather than firing inline.
#[tokio::test(flavor = "current_thread")]
async fn uv_write_callback_is_deferred() {
  run_test(async |runtime, uv_loop| {
    let fired = Rc::new(Cell::new(false));
    let fired_ptr = Rc::into_raw(fired.clone());

    unsafe extern "C" fn write_cb(req: *mut uv_write_t, status: i32) {
      assert_eq!(status, 0);
      let fired = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      fired.set(true);
      let _ = Rc::into_raw(fired);
    }

    // --- Set up a server ---
    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();

    unsafe extern "C" fn on_connection(server: *mut uv_stream_t, _status: i32) {
      let _ = server;
    }

    let server_port: u16;
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);

      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());

      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));
      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        1,
        Some(on_connection),
      ));

      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      server_port = u16::from_be(name.assume_init_ref().sin_port);
    }

    // --- Connect a client ---
    let connected = Rc::new(Cell::new(false));
    let connected_ptr = Rc::into_raw(connected.clone());

    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      assert_eq!(status, 0);
      let connected = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      connected.set(true);
      let _ = Rc::into_raw(connected);
    }

    let mut client = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let client_ptr = client.as_mut_ptr();
    let mut connect_req = std::mem::MaybeUninit::<uv_connect_t>::uninit();
    let connect_req_ptr = connect_req.as_mut_ptr();

    unsafe {
      uv_tcp_init(uv_loop, client_ptr);
      (*connect_req_ptr).data = connected_ptr as *mut c_void;

      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), server_port as i32, addr.as_mut_ptr());

      assert_ok(uv_tcp_connect(
        connect_req_ptr,
        client_ptr,
        addr.as_ptr() as *const c_void,
        Some(on_connect),
      ));
    }

    // Poll until connected.
    for _ in 0..100 {
      tick(runtime).await;
      if connected.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }
    assert!(connected.get(), "Client should have connected");

    // Accept the connection on the server side.
    let mut accepted = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let accepted_ptr = accepted.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, accepted_ptr);
      assert_ok(uv_accept(
        server_ptr as *mut uv_stream_t,
        accepted_ptr as *mut uv_stream_t,
      ));
    }

    // Now write a small buffer — should succeed via try_write but the
    // callback must NOT fire synchronously.
    let write_data = b"hello";
    let mut write_req = std::mem::MaybeUninit::<uv_write_t>::uninit();
    let write_req_ptr = write_req.as_mut_ptr();

    unsafe {
      (*write_req_ptr).data = fired_ptr as *mut c_void;
      let buf = uv_buf_t {
        base: write_data.as_ptr() as *mut _,
        len: write_data.len(),
      };
      assert_ok(uv_write(
        write_req_ptr,
        client_ptr as *mut uv_stream_t,
        &buf,
        1,
        Some(write_cb),
      ));
    }

    // The callback must NOT have fired yet (it should be deferred).
    assert!(
      !fired.get(),
      "uv_write callback must not fire synchronously"
    );

    // Tick the event loop — now the callback should fire.
    for _ in 0..100 {
      tick(runtime).await;
      if fired.get() {
        break;
      }
      tokio::time::sleep(std::time::Duration::from_millis(1)).await;
    }
    assert!(
      fired.get(),
      "write callback should fire after event loop tick"
    );

    // Cleanup.
    unsafe {
      uv_close(accepted_ptr as *mut uv_handle_t, None);
      uv_close(client_ptr as *mut uv_handle_t, None);
      uv_close(server_ptr as *mut uv_handle_t, None);
      Rc::from_raw(connected_ptr);
      Rc::from_raw(fired_ptr);
    }
    tick(runtime).await;
  })
  .await;
}

// ========== TCP batch accept ==========

/// Verify that multiple connections queued before a tick are all accepted
/// in a single event loop iteration. This prevents starvation when the
/// connection handler does async work (e.g., Deno.listenTls) that delays
/// returning to the I/O phase.
#[tokio::test(flavor = "current_thread")]
async fn tcp_batch_accept() {
  run_test(async |runtime, uv_loop| {
    // Shared state passed through server.data: a counter and a Vec of
    // heap-allocated accepted client handles (so uv_close's deferred
    // processing doesn't hit a dangling stack pointer).
    struct AcceptState {
      count: Cell<u32>,
      clients: RefCell<Vec<*mut uv_tcp_t>>,
    }
    let state = Rc::new(AcceptState {
      count: Cell::new(0),
      clients: RefCell::new(Vec::new()),
    });
    let state_ptr = Rc::into_raw(state.clone());

    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();

    unsafe extern "C" fn on_connection(
      server: *mut uv_stream_t,
      status: i32,
    ) {
      unsafe {
        assert_eq!(status, 0);
        let state_ptr = (*server).data as *const AcceptState;
        let state = &*state_ptr;

        // Heap-allocate the client handle so it stays valid until
        // uv_close processes it in the close phase.
        let client_ptr = Box::into_raw(Box::new(
          std::mem::MaybeUninit::<uv_tcp_t>::uninit(),
        )) as *mut uv_tcp_t;
        let loop_ = (*(server as *const uv_tcp_t)).loop_;
        uv_tcp_init(loop_, client_ptr);
        let rc = uv_accept(server, client_ptr as *mut uv_stream_t);
        assert_eq!(rc, 0);
        state.count.set(state.count.get() + 1);

        // Track the heap pointer so the outer scope can close + free them.
        state.clients.borrow_mut().push(client_ptr);
      }
    }

    let server_port: u16;
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);
      (*server_ptr).data = state_ptr as *mut c_void;

      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());
      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));
      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        128,
        Some(on_connection),
      ));

      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      server_port = u16::from_be(name.assume_init_ref().sin_port);
    }

    // Open multiple connections BEFORE ticking the event loop so they all
    // land in the same poll_accept batch.
    const NUM_CONNECTIONS: u32 = 8;
    let mut client_streams = Vec::new();
    for _ in 0..NUM_CONNECTIONS {
      let stream =
        tokio::net::TcpStream::connect(format!("127.0.0.1:{}", server_port))
          .await
          .unwrap();
      client_streams.push(stream);
    }

    // A single tick should accept all connections thanks to batch-accept.
    tick(runtime).await;

    let count = state.count.get();
    assert_eq!(
      count, NUM_CONNECTIONS,
      "Expected all {NUM_CONNECTIONS} connections to be accepted in one tick, got {count}"
    );

    // Cleanup: close all accepted client handles, then the server.
    drop(client_streams);
    unsafe {
      for client_ptr in state.clients.borrow().iter() {
        uv_close(*client_ptr as *mut uv_handle_t, None);
      }
      uv_close(server_ptr as *mut uv_handle_t, None);
    }
    // Tick to process deferred closes.
    tick(runtime).await;

    // Free heap-allocated client handles now that close phase is done.
    unsafe {
      for client_ptr in state.clients.borrow().iter() {
        drop(Box::from_raw(
          *client_ptr as *mut std::mem::MaybeUninit<uv_tcp_t>,
        ));
      }
      Rc::from_raw(state_ptr);
    }
  })
  .await;
}

// ========== Pipe handle lifecycle ==========

// UV_HANDLE_ACTIVE flag value (matches uv_compat.rs private const)
#[cfg(unix)]
const UV_HANDLE_ACTIVE: u32 = 1 << 0;

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_open_not_active_until_read_start() {
  run_test(async |runtime, uv_loop| {
    // Create an OS pipe pair.
    let mut pipe_fds = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(pipe_fds.as_mut_ptr()) }, 0);
    let read_fd = pipe_fds[0];
    let write_fd = pipe_fds[1];
    let _write_guard = FdGuard(write_fd);

    // Init and open a uv_pipe_t on the read end.
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_ok(pipe::uv_pipe_open(&mut pipe, pipe_fds[0]));
    }

    // After uv_pipe_open, the handle should NOT be active.
    // This allows the event loop to exit when the pipe is idle.
    assert_eq!(
      pipe.flags & UV_HANDLE_ACTIVE,
      0,
      "pipe should not be active after uv_pipe_open"
    );

    // Start reading -- now the handle should become active.
    unsafe extern "C" fn alloc_cb(
      _handle: *mut uv_handle_t,
      suggested_size: usize,
      buf: *mut uv_buf_t,
    ) {
      // SAFETY: malloc + writing to out-param buf.
      unsafe {
        let ptr = libc::malloc(suggested_size) as *mut c_char;
        (*buf).base = ptr;
        (*buf).len = suggested_size;
      }
    }
    unsafe extern "C" fn read_cb(
      _stream: *mut uv_stream_t,
      _nread: isize,
      buf: *const uv_buf_t,
    ) {
      // SAFETY: freeing the buffer allocated by alloc_cb.
      unsafe {
        if !(*buf).base.is_null() {
          libc::free((*buf).base as *mut c_void);
        }
      }
    }
    unsafe {
      assert_ok(pipe::read_start_pipe(
        &mut pipe,
        Some(alloc_cb),
        Some(read_cb),
      ));
    }
    assert_ne!(
      pipe.flags & UV_HANDLE_ACTIVE,
      0,
      "pipe should be active after read_start"
    );

    // Stop reading and tick the loop so poll_pipe_handle deactivates it.
    unsafe {
      pipe::read_stop_pipe(&mut pipe);
    }
    tick(runtime).await;

    assert_eq!(
      pipe.flags & UV_HANDLE_ACTIVE,
      0,
      "pipe should not be active after read_stop + tick"
    );

    // Cleanup: close the pipe handle.
    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(read_fd);
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_listener_transfers_raw_fd_ownership() {
  run_test(async |runtime, uv_loop| {
    let socket_path = pipe_test_socket_path("pipe-owner");
    let socket_path = socket_path.to_string_lossy().into_owned();
    let mut pipe = new_pipe(false);

    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_ok(pipe::uv_pipe_bind(&mut pipe, &socket_path));
    }
    let fd = pipe.fd().expect("bound pipe should have a descriptor");
    assert_eq!(pipe.internal_fd, Some(fd));

    unsafe {
      assert_ok(pipe::uv_pipe_listen(&mut pipe, 128, None));
    }
    assert!(
      pipe.internal_fd.is_none(),
      "the raw owner must be cleared after listener adoption"
    );
    assert!(pipe.internal_listener.is_some());
    assert_eq!(pipe.fd(), Some(fd));

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(fd);
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_accept_keeps_only_the_tokio_fd_owner() {
  use std::os::unix::io::AsRawFd;

  run_test(async |runtime, uv_loop| {
    let (accepted, peer) = std::os::unix::net::UnixStream::pair().unwrap();
    accepted.set_nonblocking(true).unwrap();
    let accepted = tokio::net::UnixStream::from_std(accepted).unwrap();
    let fd = accepted.as_raw_fd();

    let mut server = new_pipe(false);
    let mut client = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut server, 0));
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut client, 0));
    }
    server.internal_backlog.push_back(accepted);

    unsafe {
      assert_ok(pipe::uv_pipe_accept(&mut server, &mut client));
    }
    assert!(
      client.internal_fd.is_none(),
      "an accepted Tokio stream must be the sole descriptor owner"
    );
    assert!(client.internal_stream.is_some());
    assert_eq!(client.fd(), Some(fd));

    unsafe {
      uv_close(&mut client as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(&mut server as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(fd);
    drop(peer);
  })
  .await;
}

#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_bound_connect_transfers_raw_fd_ownership() {
  run_test(async |runtime, uv_loop| {
    let server_path = pipe_test_socket_path("pipe-connect-server");
    let client_path = pipe_test_socket_path("pipe-connect-client");
    let listener = tokio::net::UnixListener::bind(&server_path).unwrap();
    let server_path = server_path.to_string_lossy().into_owned();
    let client_path = client_path.to_string_lossy().into_owned();

    let mut pipe = new_pipe(false);
    let mut req = new_connect();
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_ok(pipe::uv_pipe_bind(&mut pipe, &client_path));
    }
    let fd = pipe.fd().expect("bound pipe should have a descriptor");

    unsafe {
      assert_ok(pipe::uv_pipe_connect(
        &mut req,
        &mut pipe,
        &server_path,
        None,
      ));
    }
    assert!(
      pipe.internal_fd.is_none(),
      "the connect future must take ownership of the bound descriptor"
    );
    assert_eq!(pipe.fd(), Some(fd));

    for _ in 0..10 {
      tick(runtime).await;
      if pipe.internal_stream.is_some() {
        break;
      }
      tokio::task::yield_now().await;
    }

    assert!(
      pipe.internal_fd.is_none(),
      "a connected Tokio stream must be the sole descriptor owner"
    );
    assert!(pipe.internal_stream.is_some());
    assert_eq!(pipe.fd(), Some(fd));

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(fd);

    drop(listener);
    #[allow(
      clippy::disallowed_methods,
      reason = "clean up the real Unix socket created by Tokio"
    )]
    let _ = std::fs::remove_file(server_path);
  })
  .await;
}

/// Regression test for https://github.com/denoland/deno/issues/33923.
///
/// On Windows, when all named-pipe instances are in use (e.g., Docker
/// Desktop under load), `CreateFileW` returns `ERROR_PIPE_BUSY` (231).
/// libuv handles this by transparently retrying via `WaitNamedPipeW` on
/// a worker thread; node code (like `docker-modem`) relies on this. We
/// must do the same — without it, the connection surfaces as
/// `connect EINVAL` to JavaScript.
#[cfg(windows)]
#[tokio::test(flavor = "current_thread")]
#[ignore = "fails on Windows: creating the replacement server instance returns ERROR_PIPE_BUSY while client1 still holds the pipe"]
async fn pipe_connect_retries_on_error_pipe_busy() {
  use tokio::net::windows::named_pipe::ClientOptions;
  use tokio::net::windows::named_pipe::ServerOptions;
  // Unique pipe name per test run.
  let pipe_name =
    format!(r"\\.\pipe\deno-uvcompat-busy-{}", std::process::id());

  // Server with max_instances=1 -- only one client can be connected at
  // a time. The first server instance must use first_pipe_instance(true).
  let server = ServerOptions::new()
    .first_pipe_instance(true)
    .max_instances(1)
    .create(&pipe_name)
    .unwrap();

  // Client 1 connects, consuming the only instance.
  let _client1 = ClientOptions::new().open(&pipe_name).unwrap();
  // Drive the server's ConnectNamedPipe so the pair is fully established.
  server.connect().await.unwrap();

  // Sanity: a second synchronous open MUST now return ERROR_PIPE_BUSY.
  // (If this assertion fails, the test setup no longer triggers the
  // condition we're trying to exercise.)
  let busy_err = ClientOptions::new().open(&pipe_name).unwrap_err();
  assert_eq!(
    busy_err.raw_os_error(),
    Some(231),
    "expected ERROR_PIPE_BUSY, got {:?}",
    busy_err
  );

  // Now exercise the retry helper. It should block in WaitNamedPipeW
  // until we drop the existing server and create a fresh instance.
  let pipe_name_clone = pipe_name.clone();
  let join = tokio::task::spawn_blocking(move || {
    pipe::wait_named_pipe_and_open(&pipe_name_clone)
  });

  // Give the worker a moment to actually enter WaitNamedPipeW. Without
  // this the new server instance below could appear before the wait
  // starts, masking whether the retry actually waits.
  tokio::time::sleep(std::time::Duration::from_millis(100)).await;
  assert!(!join.is_finished(), "wait must block while pipe is busy");

  // Free the instance: drop the original server, then create a new one.
  drop(server);
  let new_server = ServerOptions::new()
    .first_pipe_instance(false)
    .create(&pipe_name)
    .unwrap();
  // Drive the server side so the client's CreateFileW can complete.
  let connect_fut = tokio::spawn(async move {
    new_server.connect().await.unwrap();
    new_server
  });

  // The retry helper must observe the new instance and succeed.
  let result = tokio::time::timeout(std::time::Duration::from_secs(5), join)
    .await
    .expect("wait_named_pipe_and_open did not complete in time")
    .expect("spawn_blocking join failed")
    .expect("wait_named_pipe_and_open returned an error");

  // Hand-off succeeded: result is a connected client.
  drop(result);
  let _ = connect_fut.await;
}

/// End-to-end check that `uv_pipe_connect` returns successfully (0 from
/// the function, status=0 to the connect callback) even when the initial
/// `ClientOptions::open()` fails with `ERROR_PIPE_BUSY`. Prior to the
/// retry fix, this scenario surfaced as `UV_EINVAL` (the
/// `connect EINVAL //./pipe/...` error from #33923).
#[cfg(windows)]
#[tokio::test(flavor = "current_thread")]
#[ignore = "fails on Windows: creating the replacement server instance returns ERROR_PIPE_BUSY while client1 still holds the pipe"]
async fn uv_pipe_connect_busy_then_succeeds() {
  use std::sync::atomic::AtomicI32;
  use std::sync::atomic::Ordering;

  use tokio::net::windows::named_pipe::ClientOptions;
  use tokio::net::windows::named_pipe::ServerOptions;

  let pipe_name =
    format!(r"\\.\pipe\deno-uvcompat-busy-cb-{}", std::process::id());

  // Saturate the pipe so the synchronous open in uv_pipe_connect hits
  // ERROR_PIPE_BUSY.
  let server = ServerOptions::new()
    .first_pipe_instance(true)
    .max_instances(1)
    .create(&pipe_name)
    .unwrap();
  let _client1 = ClientOptions::new().open(&pipe_name).unwrap();
  server.connect().await.unwrap();

  run_test(async |runtime, uv_loop| {
    // Static result slot for the connect callback. The pointer is
    // stable for the test's duration.
    static RESULT: AtomicI32 = AtomicI32::new(i32::MIN);
    RESULT.store(i32::MIN, Ordering::SeqCst);

    unsafe extern "C" fn connect_cb(_req: *mut uv_connect_t, status: i32) {
      RESULT.store(status, Ordering::SeqCst);
    }

    let mut pipe = pipe::new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
    }

    let mut req = new_connect();
    let rc = unsafe {
      pipe::uv_pipe_connect(&mut req, &mut pipe, &pipe_name, Some(connect_cb))
    };
    // The retry path returns 0 synchronously; the callback fires later.
    assert_eq!(rc, 0, "uv_pipe_connect should defer, not fail with {rc}");
    assert_eq!(
      RESULT.load(Ordering::SeqCst),
      i32::MIN,
      "callback must not fire before the pipe is free"
    );

    // Free up the pipe and create a new server instance so the worker's
    // WaitNamedPipeW returns.
    drop(server);
    let new_server = ServerOptions::new()
      .first_pipe_instance(false)
      .create(&pipe_name)
      .unwrap();
    // Drive the server side concurrently so the client's CreateFileW
    // (issued from the retry worker) can complete.
    let server_task = tokio::spawn(async move {
      new_server.connect().await.unwrap();
      new_server
    });

    // Tick the loop until the callback fires (with timeout).
    let deadline =
      std::time::Instant::now() + std::time::Duration::from_secs(5);
    while RESULT.load(Ordering::SeqCst) == i32::MIN {
      if std::time::Instant::now() > deadline {
        panic!("connect callback did not fire within timeout");
      }
      tick(runtime).await;
      tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert_eq!(
      RESULT.load(Ordering::SeqCst),
      0,
      "expected status=0, got {}",
      RESULT.load(Ordering::SeqCst)
    );

    let _ = server_task.await;
    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

// ========== Waker thread safety ==========

/// Regression test for https://github.com/denoland/deno/issues/35171.
/// On Windows, TTY readiness is delivered from thread pool wait
/// threads and line mode reader threads, so per-handle wakers can be
/// invoked off the loop thread while `run_io` is draining the ready
/// queues. The old `RefCell` based queue panicked with "RefCell
/// already borrowed" (and was UB) under that race; the queues are now
/// `Mutex` + atomics. This test hammers a waker from multiple threads
/// while the main thread drains, mirroring the `run_io` drain loop.
#[test]
fn handle_waker_cross_thread_wake_race() {
  use std::sync::atomic::AtomicBool;
  use std::sync::atomic::Ordering;

  let shared = super::waker::LoopShared::new();
  // Fake nonzero handle pointer; it is never dereferenced because the
  // handle is never polled, only queued and drained.
  let handle_waker = super::waker::TtyHandleWaker::new(0x8, shared.clone());

  let stop = std::sync::Arc::new(AtomicBool::new(false));
  let wake_threads: Vec<_> = (0..4)
    .map(|_| {
      let waker = std::task::Waker::from(handle_waker.clone());
      let stop = stop.clone();
      std::thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
          waker.wake_by_ref();
        }
      })
    })
    .collect();

  // Drain until we've observed enough wakes rather than looping a fixed
  // number of times: an empty-queue drain is just an uncontended lock +
  // `mem::take`, so a fixed count can race to completion before the wake
  // threads are even scheduled, leaving `drained == 0` on a loaded CI box.
  let mut drained = 0usize;
  while drained < 10_000 {
    let mut ready = std::mem::take(&mut *shared.ready_tty.lock().unwrap());
    while let Some(w) = ready.pop_front() {
      w.reset_queued();
      drained += 1;
    }
    std::hint::spin_loop();
  }

  stop.store(true, Ordering::Relaxed);
  for t in wake_threads {
    t.join().unwrap();
  }
  assert!(drained > 0, "drain loop should have observed wakes");

  // After detach, further wakes must be no-ops.
  handle_waker.detach();
  let _ = std::mem::take(&mut *shared.ready_tty.lock().unwrap());
  std::task::Waker::from(handle_waker.clone()).wake_by_ref();
  assert!(shared.ready_tty.lock().unwrap().is_empty());
}

// ========== Pipe syscall wrappers and error paths ==========

/// `bind_path`, `pending_instances` and `ipc` accessors, plus
/// `uv_pipe_set_pending_instances`.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_accessors_and_pending_instances() {
  run_test(async |_runtime, uv_loop| {
    let mut pipe = new_pipe(true);
    assert!(pipe.ipc);
    assert_eq!(pipe.pending_instances, 4);
    assert_eq!(pipe.bind_path(), None);

    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert!(!pipe.ipc, "uv_pipe_init sets ipc from its argument");
      pipe::uv_pipe_set_pending_instances(&mut pipe, 17);
    }
    assert_eq!(pipe.pending_instances, 17);
    assert_eq!(pipe.bind_path(), None);
    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
  })
  .await;
}

/// `uv_pipe_fd_for_ipc` dups a bound pipe's descriptor (with `FD_CLOEXEC`)
/// and returns -1 for a null or descriptor-less handle.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_fd_for_ipc_dups_descriptor() {
  run_test(async |runtime, uv_loop| {
    unsafe {
      assert_eq!(pipe::uv_pipe_fd_for_ipc(std::ptr::null_mut()), -1);
    }

    let socket_path = pipe_test_socket_path("pipe-ipc-dup");
    let socket_path = socket_path.to_string_lossy().into_owned();
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
    }
    // No descriptor yet: reports -1.
    assert_eq!(unsafe { pipe::uv_pipe_fd_for_ipc(&mut pipe) }, -1);

    unsafe {
      assert_ok(pipe::uv_pipe_bind(&mut pipe, &socket_path));
    }
    let fd = pipe.fd().expect("bound pipe owns an fd");
    let dup = unsafe { pipe::uv_pipe_fd_for_ipc(&mut pipe) };
    assert!(dup >= 0, "dup should succeed for a descriptor-backed pipe");
    assert_ne!(dup, fd, "the returned descriptor must be a dup");
    unsafe {
      let flags = libc::fcntl(dup, libc::F_GETFD);
      assert_ne!(flags, -1);
      assert_ne!(flags & libc::FD_CLOEXEC, 0, "dup must be close-on-exec");
      libc::close(dup);
    }

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(fd);
  })
  .await;
}

/// `uv_pipe_open` rejects negative and already-closed descriptors, and
/// leaves a valid descriptor non-blocking and inactive.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_open_rejects_invalid_fds() {
  run_test(async |runtime, uv_loop| {
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
    }
    assert_eq!(
      unsafe { pipe::uv_pipe_open(&mut pipe, -1) },
      UV_EBADF,
      "negative fd"
    );

    let mut fds = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(fds.as_mut_ptr()) }, 0);
    unsafe {
      libc::close(fds[0]);
      libc::close(fds[1]);
    }
    assert_eq!(
      unsafe { pipe::uv_pipe_open(&mut pipe, fds[0]) },
      UV_EBADF,
      "closed fd"
    );

    // A valid descriptor is accepted, made non-blocking, and does not
    // activate the handle.
    let mut good = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(good.as_mut_ptr()) }, 0);
    let read_fd = good[0];
    let write_fd = good[1];
    let _write_guard = FdGuard(write_fd);
    assert_ok(unsafe { pipe::uv_pipe_open(&mut pipe, read_fd) });
    assert_eq!(pipe.internal_fd, Some(read_fd));
    assert!(pipe.internal_async_fd.is_some());
    assert_eq!(
      pipe.flags & UV_HANDLE_ACTIVE,
      0,
      "uv_pipe_open must not activate the handle"
    );
    unsafe {
      let flags = libc::fcntl(read_fd, libc::F_GETFL);
      assert_ne!(flags & libc::O_NONBLOCK, 0);
    }

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(read_fd);
  })
  .await;
}

/// `uv_pipe_open_listener` validates the fd and records it without creating
/// an `AsyncFd` (the listener is the sole reactor registration).
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_open_listener_records_fd_without_async_fd() {
  run_test(async |runtime, uv_loop| {
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
    }
    assert_eq!(
      unsafe { pipe::uv_pipe_open_listener(&mut pipe, -1) },
      UV_EBADF
    );

    let mut fds = [0i32; 2];
    assert_eq!(
      unsafe {
        libc::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, fds.as_mut_ptr())
      },
      0
    );
    unsafe {
      libc::close(fds[0]);
    }
    assert_eq!(
      unsafe { pipe::uv_pipe_open_listener(&mut pipe, fds[0]) },
      UV_EBADF,
      "closed fd"
    );

    let mut pair = [0i32; 2];
    assert_eq!(
      unsafe {
        libc::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, pair.as_mut_ptr())
      },
      0
    );
    let peer = FdGuard(pair[1]);
    assert_ok(unsafe { pipe::uv_pipe_open_listener(&mut pipe, pair[0]) });
    assert_eq!(pipe.internal_fd, Some(pair[0]));
    assert!(
      pipe.internal_async_fd.is_none(),
      "listener path must not pre-register an AsyncFd"
    );
    assert_eq!(pipe.flags & UV_HANDLE_ACTIVE, 0);

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(pair[0]);
    drop(peer);
  })
  .await;
}

/// `uv_pipe_bind` rejects empty, NUL-containing and over-long paths, and
/// reports `EADDRINUSE` for a path already occupied by a regular file.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_bind_rejects_invalid_paths() {
  run_test(async |runtime, uv_loop| {
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
    }
    assert_eq!(unsafe { pipe::uv_pipe_bind(&mut pipe, "") }, UV_EINVAL);

    let interior_nul = "a\0b";
    assert_eq!(
      unsafe { pipe::uv_pipe_bind(&mut pipe, interior_nul) },
      UV_EINVAL
    );

    let long_fs_path = format!("/tmp/{}", "a".repeat(200));
    assert_eq!(
      unsafe { pipe::uv_pipe_bind(&mut pipe, &long_fs_path) },
      UV_EINVAL
    );

    // Abstract socket name longer than `sun_path`.
    let long_abstract = format!("\0{}", "a".repeat(200));
    assert_eq!(
      unsafe { pipe::uv_pipe_bind(&mut pipe, &long_abstract) },
      UV_EINVAL
    );
    assert_eq!(pipe.bind_path(), None);
    assert_eq!(pipe.internal_fd, None);

    // Binding over an existing regular file is EADDRINUSE.
    let occupied = pipe_test_socket_path("pipe-bind-occupied");
    std::fs::write(&occupied, b"not a socket").unwrap();
    let occupied_str = occupied.to_string_lossy().into_owned();
    let status = unsafe { pipe::uv_pipe_bind(&mut pipe, &occupied_str) };
    assert_eq!(status, UV_EADDRINUSE);
    assert_eq!(
      pipe.bind_path(),
      None,
      "a failed bind must not record the path"
    );
    assert_eq!(pipe.internal_fd, None);
    std::fs::remove_file(&occupied).unwrap();

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// Abstract Unix sockets round-trip through bind/connect/listen/accept and
/// are not unlinked on close.
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "current_thread")]
async fn pipe_abstract_socket_roundtrip() {
  run_test(async |runtime, uv_loop| {
    let name = format!(
      "\0deno-uv-abstract-{}-{}",
      std::process::id(),
      std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos()
    );

    let mut server = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut server, 0));
      assert_ok(pipe::uv_pipe_bind(&mut server, &name));
    }
    assert_eq!(server.bind_path(), Some(name.as_str()));

    unsafe extern "C" fn on_connection(
      _server: *mut uv_stream_t,
      _status: i32,
    ) {
    }
    unsafe {
      assert_ok(pipe::uv_pipe_listen(&mut server, 0, Some(on_connection)));
    }

    let connected = Rc::new(Cell::new(false));
    let connected_ptr = Rc::into_raw(connected.clone());
    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      assert_eq!(status, 0);
      let flag = unsafe { Rc::from_raw((*req).data as *const Cell<bool>) };
      flag.set(true);
      let _ = Rc::into_raw(flag);
    }
    let mut client = new_pipe(false);
    let mut req = new_connect();
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut client, 0));
      req.data = connected_ptr as *mut c_void;
      assert_ok(pipe::uv_pipe_connect(
        &mut req,
        &mut client,
        &name,
        Some(on_connect),
      ));
    }

    for _ in 0..100 {
      tick(runtime).await;
      if connected.get() {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert!(connected.get(), "abstract-socket connect should complete");

    unsafe {
      uv_close(&mut client as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(&mut server as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(unsafe { Rc::from_raw(connected_ptr) });
  })
  .await;
}

/// `uv_pipe_listen` and `uv_pipe_accept` on unbound/empty pipes report
/// EINVAL/EAGAIN.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_listen_and_accept_require_state() {
  run_test(async |runtime, uv_loop| {
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
    }
    unsafe extern "C" fn noop_conn(_: *mut uv_stream_t, _: i32) {}
    assert_eq!(
      unsafe { pipe::uv_pipe_listen(&mut pipe, 16, Some(noop_conn)) },
      UV_EINVAL,
      "listen without a bound descriptor"
    );

    let mut server = new_pipe(false);
    let mut client = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut server, 0));
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut client, 0));
    }
    assert_eq!(
      unsafe { pipe::uv_pipe_accept(&mut server, &mut client) },
      UV_EAGAIN,
      "accept with an empty backlog"
    );

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(&mut server as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(&mut client as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// `try_write_pipe` writes through a raw fd or a Tokio stream and reports
/// `UV_EBADF` when the pipe owns no descriptor.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_try_write_fd_and_stream_paths() {
  run_test(async |runtime, uv_loop| {
    // No descriptor at all.
    let mut empty = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut empty, 0));
    }
    assert_eq!(unsafe { pipe::try_write_pipe(&mut empty, b"x") }, UV_EBADF);

    // Raw fd path.
    let mut fds = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(fds.as_mut_ptr()) }, 0);
    let read_fd = fds[0];
    let write_fd = fds[1];
    let mut fd_pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut fd_pipe, 0));
      assert_ok(pipe::uv_pipe_open(&mut fd_pipe, write_fd));
    }
    assert_eq!(unsafe { pipe::try_write_pipe(&mut fd_pipe, b"hello") }, 5);
    let mut buf = [0u8; 8];
    let n = unsafe {
      libc::read(read_fd, buf.as_mut_ptr() as *mut c_void, buf.len())
    };
    assert_eq!(n, 5);
    assert_eq!(&buf[..5], b"hello");

    // Writing to the read end of a pipe fails with EBADF.
    let mut read_pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut read_pipe, 0));
      assert_ok(pipe::uv_pipe_open(&mut read_pipe, read_fd));
    }
    assert_eq!(
      unsafe { pipe::try_write_pipe(&mut read_pipe, b"nope") },
      UV_EBADF
    );

    // Tokio stream path.
    let (ours, peer) = std::os::unix::net::UnixStream::pair().unwrap();
    ours.set_nonblocking(true).unwrap();
    let ours = tokio::net::UnixStream::from_std(ours).unwrap();
    let mut stream_pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut stream_pipe, 0));
    }
    stream_pipe.internal_stream = Some(ours);
    // Tokio's `try_write` consults the reactor's cached readiness, so wait
    // for the initial writable event before writing.
    {
      stream_pipe
        .internal_stream
        .as_ref()
        .unwrap()
        .writable()
        .await
        .unwrap();
    }
    assert_eq!(
      unsafe { pipe::try_write_pipe(&mut stream_pipe, b"world") },
      5
    );
    use std::io::Read;
    let mut peer = peer;
    peer
      .set_read_timeout(Some(std::time::Duration::from_secs(5)))
      .unwrap();
    let mut got = [0u8; 8];
    assert_eq!(peer.read(&mut got).unwrap(), 5);
    assert_eq!(&got[..5], b"world");

    // WouldBlock is reported as UV_EAGAIN once the pipe buffer is full.
    let mut saw_eagain = false;
    for _ in 0..32 {
      let status = unsafe { pipe::try_write_pipe(&mut fd_pipe, &[0u8; 65536]) };
      if status == UV_EAGAIN {
        saw_eagain = true;
        break;
      }
      assert!(status >= 0, "unexpected write error: {status}");
    }
    assert!(saw_eagain, "a full non-blocking pipe should report EAGAIN");

    unsafe {
      uv_close(&mut fd_pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(&mut read_pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(&mut empty as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(&mut stream_pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(write_fd);
    assert_fd_closed(read_fd);
  })
  .await;
}

/// Queued writes and in-flight connects make `try_write_pipe` refuse with
/// EAGAIN so writes stay ordered.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_try_write_defers_behind_queue_and_connect() {
  run_test(async |runtime, uv_loop| {
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
    }
    pipe
      .internal_write_queue
      .push_back(super::tcp::WritePending {
        req: std::ptr::null_mut(),
        data: Vec::new(),
        offset: 0,
        iovecs: None,
        cb: None,
        status: None,
      });
    assert_eq!(
      unsafe { pipe::try_write_pipe(&mut pipe, b"x") },
      UV_EAGAIN,
      "a queued write must be drained first"
    );
    pipe.internal_write_queue.clear();

    // A pending connect holds the descriptor, so writes must queue.
    let socket_path = pipe_test_socket_path("pipe-try-write-connect");
    let listener = tokio::net::UnixListener::bind(&socket_path).unwrap();
    let socket_path = socket_path.to_string_lossy().into_owned();
    let mut req = new_connect();
    unsafe {
      assert_ok(pipe::uv_pipe_connect(
        &mut req,
        &mut pipe,
        &socket_path,
        None,
      ));
    }
    assert!(pipe.internal_connect.is_some());
    assert_eq!(unsafe { pipe::try_write_pipe(&mut pipe, b"x") }, UV_EAGAIN);

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(listener);
    let _ = std::fs::remove_file(socket_path);
  })
  .await;
}

/// `close_pipe` cancels queued writes with `UV_ECANCELED`.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_close_cancels_pending_writes() {
  run_test(async |_runtime, uv_loop| {
    let status = Rc::new(Cell::new(0i32));
    let status_ptr = Rc::into_raw(status.clone());
    unsafe extern "C" fn write_cb(req: *mut uv_write_t, status: i32) {
      let cell = unsafe { Rc::from_raw((*req).data as *const Cell<i32>) };
      cell.set(status);
      let _ = Rc::into_raw(cell);
    }

    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
    }
    let mut req = new_write();
    req.data = status_ptr as *mut c_void;
    pipe
      .internal_write_queue
      .push_back(super::tcp::WritePending {
        req: &mut req,
        data: b"pending".to_vec(),
        offset: 0,
        iovecs: None,
        cb: Some(write_cb),
        status: None,
      });

    unsafe {
      pipe::close_pipe(&mut pipe);
    }
    assert_eq!(status.get(), UV_ECANCELED);
    assert!(pipe.internal_write_queue.is_empty());
    drop(unsafe { Rc::from_raw(status_ptr) });
  })
  .await;
}

/// `read_start_pipe` validates its callbacks and rejects closing handles.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_read_start_validates_arguments() {
  run_test(async |runtime, uv_loop| {
    unsafe extern "C" fn alloc_cb(
      _handle: *mut uv_handle_t,
      suggested_size: usize,
      buf: *mut uv_buf_t,
    ) {
      unsafe {
        (*buf).base = libc::malloc(suggested_size) as *mut c_char;
        (*buf).len = suggested_size;
      }
    }
    unsafe extern "C" fn read_cb(
      _stream: *mut uv_stream_t,
      _nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        if !(*buf).base.is_null() {
          libc::free((*buf).base as *mut c_void);
        }
      }
    }

    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_eq!(
        pipe::read_start_pipe(&mut pipe, None, Some(read_cb)),
        UV_EINVAL
      );
      assert_eq!(
        pipe::read_start_pipe(&mut pipe, Some(alloc_cb), None),
        UV_EINVAL
      );
      pipe.flags |= UV_HANDLE_CLOSING;
      assert_eq!(
        pipe::read_start_pipe(&mut pipe, Some(alloc_cb), Some(read_cb)),
        UV_EINVAL
      );
      pipe.flags &= !UV_HANDLE_CLOSING;
    }
    assert!(!pipe.internal_reading);

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// Starting a read on a descriptor-backed pipe lazily registers an `AsyncFd`.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_read_start_lazily_registers_async_fd() {
  run_test(async |runtime, uv_loop| {
    unsafe extern "C" fn alloc_cb(
      _handle: *mut uv_handle_t,
      suggested_size: usize,
      buf: *mut uv_buf_t,
    ) {
      unsafe {
        (*buf).base = libc::malloc(suggested_size) as *mut c_char;
        (*buf).len = suggested_size;
      }
    }
    unsafe extern "C" fn read_cb(
      _stream: *mut uv_stream_t,
      _nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        if !(*buf).base.is_null() {
          libc::free((*buf).base as *mut c_void);
        }
      }
    }

    let socket_path = pipe_test_socket_path("pipe-lazy-asyncfd");
    let socket_path = socket_path.to_string_lossy().into_owned();
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_ok(pipe::uv_pipe_bind(&mut pipe, &socket_path));
    }
    assert!(pipe.internal_fd.is_some());
    assert!(
      pipe.internal_async_fd.is_none(),
      "bind does not register an AsyncFd"
    );

    unsafe {
      assert_ok(pipe::read_start_pipe(
        &mut pipe,
        Some(alloc_cb),
        Some(read_cb),
      ));
    }
    assert!(
      pipe.internal_async_fd.is_some(),
      "read_start registers the fd with the reactor"
    );
    assert_ne!(pipe.flags & UV_HANDLE_ACTIVE, 0);

    unsafe {
      pipe::read_stop_pipe(&mut pipe);
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// A failed connect fires its callback with a negative UV status.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_connect_failure_fires_callback() {
  run_test(async |runtime, uv_loop| {
    let status = Rc::new(Cell::new(0i32));
    let status_ptr = Rc::into_raw(status.clone());
    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      let cell = unsafe { Rc::from_raw((*req).data as *const Cell<i32>) };
      cell.set(status);
      let _ = Rc::into_raw(cell);
    }

    let missing = pipe_test_socket_path("pipe-connect-missing");
    let missing = missing.to_string_lossy().into_owned();
    let mut pipe = new_pipe(false);
    let mut req = new_connect();
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      req.data = status_ptr as *mut c_void;
      assert_ok(pipe::uv_pipe_connect(
        &mut req,
        &mut pipe,
        &missing,
        Some(on_connect),
      ));
    }
    assert!(pipe.internal_connect.is_some());

    for _ in 0..100 {
      tick(runtime).await;
      if status.get() != 0 {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert_eq!(status.get(), UV_ENOENT);
    assert!(pipe.internal_connect.is_none());
    assert!(pipe.internal_stream.is_none());

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(unsafe { Rc::from_raw(status_ptr) });
  })
  .await;
}

/// Reads hit EOF when the writer closes, and deferred shutdown completes for
/// both fd-backed and stream-backed pipes.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_read_eof_and_fd_shutdown() {
  run_test(async |runtime, uv_loop| {
    let nread = Rc::new(Cell::new(0isize));
    let nread_ptr = Rc::into_raw(nread.clone());
    unsafe extern "C" fn alloc_cb(
      _handle: *mut uv_handle_t,
      suggested_size: usize,
      buf: *mut uv_buf_t,
    ) {
      unsafe {
        (*buf).base = libc::malloc(suggested_size) as *mut c_char;
        (*buf).len = suggested_size;
      }
    }
    unsafe extern "C" fn read_cb(
      stream: *mut uv_stream_t,
      nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        if !(*buf).base.is_null() {
          libc::free((*buf).base as *mut c_void);
        }
        let cell = Rc::from_raw((*stream).data as *const Cell<isize>);
        cell.set(nread);
        let _ = Rc::into_raw(cell);
      }
    }

    let mut fds = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(fds.as_mut_ptr()) }, 0);
    let read_fd = fds[0];
    let write_fd = fds[1];
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_ok(pipe::uv_pipe_open(&mut pipe, read_fd));
      (*pipe_as_stream(&mut pipe)).data = nread_ptr as *mut c_void;
      assert_ok(pipe::read_start_pipe(
        &mut pipe,
        Some(alloc_cb),
        Some(read_cb),
      ));
      // Close the writer: the next read observes EOF.
      libc::close(write_fd);
    }

    for _ in 0..100 {
      tick(runtime).await;
      if nread.get() != 0 {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert_eq!(nread.get(), UV_EOF as isize);
    assert!(!pipe.internal_reading);

    // Deferred shutdown on an fd-backed pipe.
    let status = Rc::new(Cell::new(0i32));
    let status_ptr = Rc::into_raw(status.clone());
    unsafe extern "C" fn shutdown_cb(req: *mut uv_shutdown_t, status: i32) {
      let cell = unsafe { Rc::from_raw((*req).data as *const Cell<i32>) };
      cell.set(status);
      let _ = Rc::into_raw(cell);
    }
    let mut pair = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(pair.as_mut_ptr()) }, 0);
    let peer = FdGuard(pair[0]);
    let mut shutdown_pipe = new_pipe(false);
    let mut req = new_shutdown();
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut shutdown_pipe, 0));
      assert_ok(pipe::uv_pipe_open(&mut shutdown_pipe, pair[1]));
      req.data = status_ptr as *mut c_void;
      assert_ok(uv_shutdown(
        &mut req,
        pipe_as_stream(&mut shutdown_pipe),
        Some(shutdown_cb),
      ));
    }
    assert!(shutdown_pipe.internal_shutdown.is_some());
    for _ in 0..100 {
      tick(runtime).await;
      if status.get() != 0 || shutdown_pipe.internal_shutdown.is_none() {
        // The callback status is 0 on success; detect completion by the
        // pending shutdown being taken.
        if shutdown_pipe.internal_shutdown.is_none() {
          break;
        }
      }
      tokio::task::yield_now().await;
    }
    assert!(
      shutdown_pipe.internal_shutdown.is_none(),
      "fd-backed shutdown should complete on the next poll"
    );
    assert_eq!(status.get(), 0);

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(
        &mut shutdown_pipe as *mut uv_pipe_t as *mut uv_handle_t,
        None,
      );
    }
    tick(runtime).await;
    drop(peer);
    assert_fd_closed(read_fd);
    assert_fd_closed(pair[1]);
    drop(unsafe { Rc::from_raw(nread_ptr) });
    drop(unsafe { Rc::from_raw(status_ptr) });
  })
  .await;
}

/// Deferred shutdown on a Tokio-stream-backed pipe calls `shutdown(2)`.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn pipe_stream_shutdown_fires_callback() {
  run_test(async |runtime, uv_loop| {
    use std::os::unix::io::AsRawFd;

    let status = Rc::new(Cell::new(-1i32));
    let status_ptr = Rc::into_raw(status.clone());
    unsafe extern "C" fn shutdown_cb(req: *mut uv_shutdown_t, status: i32) {
      let cell = unsafe { Rc::from_raw((*req).data as *const Cell<i32>) };
      cell.set(status);
      let _ = Rc::into_raw(cell);
    }

    let (ours, peer) = std::os::unix::net::UnixStream::pair().unwrap();
    let peer_fd = peer.as_raw_fd();
    ours.set_nonblocking(true).unwrap();
    let ours = tokio::net::UnixStream::from_std(ours).unwrap();
    let mut pipe = new_pipe(false);
    let mut req = new_shutdown();
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
    }
    pipe.internal_stream = Some(ours);
    unsafe {
      req.data = status_ptr as *mut c_void;
      assert_ok(uv_shutdown(
        &mut req,
        pipe_as_stream(&mut pipe),
        Some(shutdown_cb),
      ));
    }
    assert!(pipe.internal_shutdown.is_some());

    for _ in 0..100 {
      tick(runtime).await;
      if pipe.internal_shutdown.is_none() {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert!(pipe.internal_shutdown.is_none());
    assert_eq!(status.get(), 0);

    // The peer observes end-of-stream after SHUT_WR.
    use std::io::Read;
    let mut peer = peer;
    peer
      .set_read_timeout(Some(std::time::Duration::from_secs(5)))
      .unwrap();
    let mut buf = [0u8; 4];
    assert_eq!(peer.read(&mut buf).unwrap(), 0);

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    let _ = peer_fd;
    drop(peer);
    drop(unsafe { Rc::from_raw(status_ptr) });
  })
  .await;
}

/// Reinterpret a pipe handle as the stream view that shares its header.
#[cfg(unix)]
fn pipe_as_stream(pipe: &mut uv_pipe_t) -> *mut uv_stream_t {
  pipe as *mut uv_pipe_t as *mut uv_stream_t
}

// ========== TCP helpers: iovec cursor, fd/IPC, sockaddr mapping ==========

/// `IovecCursor` tracks the unwritten window across partial and full writes.
#[test]
fn iovec_cursor_tracks_unwritten_window() {
  use std::io::IoSlice;

  let a = b"hello".to_vec();
  let b = b"world!!".to_vec();
  let mut bufs: smallvec::SmallVec<[uv_buf_t; 4]> = smallvec::SmallVec::new();
  bufs.push(uv_buf_t {
    base: a.as_ptr() as *mut c_char,
    len: a.len(),
  });
  bufs.push(uv_buf_t {
    base: b.as_ptr() as *mut c_char,
    len: b.len(),
  });

  let mut cur = super::tcp::IovecCursor::new(bufs);
  assert!(!cur.is_empty());
  assert_eq!(cur.remaining(), a.len() + b.len());
  assert_eq!(unsafe { cur.head_slice() }, b"hello");

  // Partial write stays within the head iovec.
  cur.advance(2);
  assert_eq!(cur.head_index, 0);
  assert_eq!(cur.head_off, 2);
  assert_eq!(unsafe { cur.head_slice() }, b"llo");
  assert_eq!(cur.remaining(), 10);

  // Exactly consuming the head advances to the next iovec.
  cur.advance(3);
  assert_eq!(cur.head_index, 1);
  assert_eq!(cur.head_off, 0);
  assert_eq!(unsafe { cur.head_slice() }, b"world!!");

  let mut slices: smallvec::SmallVec<[IoSlice; 16]> = smallvec::SmallVec::new();
  unsafe {
    cur.io_slices(&mut slices);
  }
  assert_eq!(slices.len(), 1);
  assert_eq!(&*slices[0], b"world!!");
  // Drop the slices so they release the immutable borrow of `cur`.
  drop(slices);

  // Advancing past the end with a zero-sized step is a no-op.
  cur.advance(0);
  assert_eq!(cur.head_index, 1);
  // Consume the rest.
  cur.advance(7);
  assert!(cur.is_empty());
  assert_eq!(cur.remaining(), 0);
  assert_eq!(unsafe { cur.head_slice() }, b"");
  let mut empty_slices: smallvec::SmallVec<[IoSlice; 16]> =
    smallvec::SmallVec::new();
  unsafe {
    cur.io_slices(&mut empty_slices);
  }
  assert!(empty_slices.is_empty());
}

/// Null and zero-length iovecs are skipped, and a null head yields no slice.
#[test]
fn iovec_cursor_skips_empty_iovecs() {
  use std::io::IoSlice;

  let data = b"abc".to_vec();
  let mut bufs: smallvec::SmallVec<[uv_buf_t; 4]> = smallvec::SmallVec::new();
  // Null base at the head.
  bufs.push(uv_buf_t {
    base: std::ptr::null_mut(),
    len: 0,
  });
  // Zero-length entry in the tail.
  bufs.push(uv_buf_t {
    base: data.as_ptr() as *mut c_char,
    len: 0,
  });
  // Null base with a non-zero length in the tail.
  bufs.push(uv_buf_t {
    base: std::ptr::null_mut(),
    len: 4,
  });
  // Real data in the tail.
  bufs.push(uv_buf_t {
    base: data.as_ptr() as *mut c_char,
    len: data.len(),
  });

  let mut cur = super::tcp::IovecCursor::new(bufs);
  assert_eq!(unsafe { cur.head_slice() }, b"");
  // Head is skipped as empty, so advancing zero bytes leaves it in place.
  cur.advance(0);
  assert_eq!(cur.head_index, 0);

  // Skip the empty head (avail 0 => head_index advances).
  cur.advance(0);
  let mut slices: smallvec::SmallVec<[IoSlice; 16]> = smallvec::SmallVec::new();
  unsafe {
    cur.io_slices(&mut slices);
  }
  // The zero-length and null tail entries contribute nothing.
  assert_eq!(slices.len(), 1);
  assert_eq!(&*slices[0], b"abc");

  // A cursor over only empty entries reports empty.
  let mut only_empty: smallvec::SmallVec<[uv_buf_t; 4]> =
    smallvec::SmallVec::new();
  only_empty.push(uv_buf_t {
    base: std::ptr::null_mut(),
    len: 0,
  });
  let cur2 = super::tcp::IovecCursor::new(only_empty);
  assert!(cur2.is_empty(), "a single empty head is empty");
  assert_eq!(cur2.remaining(), 0);
}

/// `take_stream` detaches the underlying socket once.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_take_stream_detaches() {
  let mut tcp = new_tcp();
  assert!(tcp.take_stream().is_none());

  let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
  let addr = listener.local_addr().unwrap();
  let client = std::net::TcpStream::connect(addr).unwrap();
  let (accepted, _) = listener.accept().unwrap();
  accepted.set_nonblocking(true).unwrap();
  let stream = tokio::net::TcpStream::from_std(accepted).unwrap();

  tcp.internal_stream = Some(stream);
  assert!(tcp.take_stream().is_some());
  assert!(
    tcp.internal_stream.is_none(),
    "take_stream must hand off ownership exactly once"
  );
  assert!(tcp.take_stream().is_none());
  drop(client);
}

/// `uv_tcp_fd_for_ipc` dups a descriptor from the stream, listener or raw-fd
/// field, and returns -1 when the handle has none.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_fd_for_ipc_cases() {
  use std::os::unix::io::AsRawFd;

  unsafe {
    assert_eq!(uv_tcp_fd_for_ipc(std::ptr::null_mut()), -1);
  }
  let mut empty = new_tcp();
  assert_eq!(unsafe { uv_tcp_fd_for_ipc(&mut empty) }, -1);

  // Raw fd field.
  let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
  let lfd = listener.as_raw_fd();
  let mut tcp = new_tcp();
  tcp.internal_fd = Some(lfd);
  let dup = unsafe { uv_tcp_fd_for_ipc(&mut tcp) };
  assert!(dup >= 0);
  assert_ne!(dup, lfd);
  unsafe {
    let flags = libc::fcntl(dup, libc::F_GETFD);
    assert_ne!(flags & libc::FD_CLOEXEC, 0);
    libc::close(dup);
  }

  // Stream field takes precedence over the raw fd.
  let addr = listener.local_addr().unwrap();
  let client = std::net::TcpStream::connect(addr).unwrap();
  let (accepted, _) = listener.accept().unwrap();
  accepted.set_nonblocking(true).unwrap();
  let stream = tokio::net::TcpStream::from_std(accepted).unwrap();
  let sfd = stream.as_raw_fd();
  tcp.internal_stream = Some(stream);
  let dup = unsafe { uv_tcp_fd_for_ipc(&mut tcp) };
  assert!(dup >= 0);
  assert_ne!(dup, sfd);
  assert_ne!(dup, lfd, "stream fd must win over the stale raw fd");
  unsafe {
    libc::close(dup);
  }
  drop(client);
}

/// IPv6 sockaddr serialization via `uv_tcp_getsockname`'s recorded bind addr.
#[cfg(unix)]
#[test]
fn tcp_getsockname_serializes_ipv6() {
  use std::net::IpAddr;
  use std::net::Ipv6Addr;
  use std::net::SocketAddr;

  let mut tcp = new_tcp();
  tcp.internal_bind_addr =
    Some(SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), 1234));
  let mut out: libc::sockaddr_in6 = unsafe { std::mem::zeroed() };
  let mut len = std::mem::size_of::<libc::sockaddr_in6>() as c_int;
  assert_ok(unsafe {
    uv_tcp_getsockname(&tcp, &mut out as *mut _ as *mut c_void, &mut len)
  });
  assert_eq!(out.sin6_family, libc::AF_INET6 as libc::sa_family_t);
  assert_eq!(u16::from_be(out.sin6_port), 1234);
  assert_eq!(out.sin6_addr.s6_addr[15], 1);
  assert_eq!(len, std::mem::size_of::<libc::sockaddr_in6>() as c_int);

  // A handle with no address information reports EINVAL.
  let empty = new_tcp();
  assert_eq!(
    unsafe {
      uv_tcp_getsockname(&empty, &mut out as *mut _ as *mut c_void, &mut len)
    },
    UV_EINVAL
  );
}

/// Unsupported address families are rejected before any syscall.
#[cfg(unix)]
#[test]
fn tcp_bind_and_connect_reject_unknown_family() {
  let mut bad: libc::sockaddr_in = unsafe { std::mem::zeroed() };
  bad.sin_family = 0;
  let mut tcp = new_tcp();
  assert_eq!(
    unsafe { uv_tcp_bind(&mut tcp, &bad as *const _ as *const c_void, 0, 0,) },
    UV_EINVAL
  );
  let mut req = new_connect();
  assert_eq!(
    unsafe {
      uv_tcp_connect(
        &mut req,
        &mut tcp,
        &bad as *const _ as *const c_void,
        None,
      )
    },
    UV_EINVAL
  );
}

/// IPv6 addresses parse in `uv_tcp_connect` (the connect future is never
/// polled here, so no IPv6 stack is required).
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_connect_parses_ipv6_address() {
  run_test(async |runtime, uv_loop| {
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    let mut req = new_connect();
    let mut sa: libc::sockaddr_in6 = unsafe { std::mem::zeroed() };
    sa.sin6_family = libc::AF_INET6 as libc::sa_family_t;
    sa.sin6_port = 1u16.to_be();
    sa.sin6_addr.s6_addr[15] = 1; // ::1
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      assert_ok(uv_tcp_connect(
        &mut req,
        tcp_ptr,
        &sa as *const _ as *const c_void,
        None,
      ));
    }
    assert!(unsafe { (*tcp_ptr).internal_connect.is_some() });
    unsafe {
      uv_close(tcp_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// `uv_tcp_open` adopts a connected fd, honoring the stored nodelay flag.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_open_adopts_connected_fd() {
  use std::os::unix::io::AsRawFd;
  use std::os::unix::io::IntoRawFd;

  run_test(async |runtime, uv_loop| {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let client = std::net::TcpStream::connect(addr).unwrap();
    let (accepted, _) = listener.accept().unwrap();
    let fd = accepted.into_raw_fd();

    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      (*tcp_ptr).internal_nodelay = true;
      assert_ok(uv_tcp_open(tcp_ptr, fd));
    }
    unsafe {
      assert_eq!((*tcp_ptr).internal_fd, Some(fd));
      assert!((*tcp_ptr).internal_stream.is_some());
      // TCP_NODELAY should have been applied to the adopted stream.
      let nodelay = (*tcp_ptr)
        .internal_stream
        .as_ref()
        .unwrap()
        .nodelay()
        .unwrap();
      assert!(nodelay);
      let _ = (*tcp_ptr).internal_stream.as_ref().unwrap().as_raw_fd();
    }

    unsafe {
      uv_close(tcp_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(fd);
    drop(client);
  })
  .await;
}

/// `uv_tcp_open_listener` adopts already-listening and bound descriptors, and
/// rejects invalid ones. `uv_listen` then only registers the callback.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_open_listener_variants() {
  use std::os::unix::io::IntoRawFd;

  run_test(async |runtime, uv_loop| {
    unsafe extern "C" fn noop_conn(_: *mut uv_stream_t, _: i32) {}

    // Already listening: `listen(2)` is skipped.
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let listening_fd = std_listener.into_raw_fd();
    let mut listening = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let listening_ptr = listening.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, listening_ptr);
      assert_ok(uv_tcp_open_listener(listening_ptr, listening_fd));
      assert!((*listening_ptr).internal_listener.is_some());
      assert_ok(uv_listen(
        listening_ptr as *mut uv_stream_t,
        16,
        Some(noop_conn),
      ));
    }

    // Bound but not listening: open_listener transitions it via listen(2).
    let bound_fd = unsafe { libc::socket(libc::AF_INET, libc::SOCK_STREAM, 0) };
    assert!(bound_fd >= 0);
    let mut sa = std::mem::MaybeUninit::<sockaddr_in>::uninit();
    let ip = std::ffi::CString::new("127.0.0.1").unwrap();
    unsafe {
      uv_ip4_addr(ip.as_ptr(), 0, sa.as_mut_ptr());
      let sa = sa.assume_init();
      assert_eq!(
        libc::bind(
          bound_fd,
          &sa as *const _ as *const libc::sockaddr,
          std::mem::size_of::<sockaddr_in>() as libc::socklen_t,
        ),
        0
      );
    }
    let mut bound = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let bound_ptr = bound.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, bound_ptr);
      assert_ok(uv_tcp_open_listener(bound_ptr, bound_fd));
      assert!((*bound_ptr).internal_listener.is_some());
    }

    // Invalid descriptor: getsockopt and listen both fail.
    let closed = unsafe { libc::socket(libc::AF_INET, libc::SOCK_STREAM, 0) };
    unsafe {
      libc::close(closed);
    }
    assert_eq!(unsafe { uv_tcp_open_listener(bound_ptr, closed) }, UV_EBADF);

    unsafe {
      uv_close(listening_ptr as *mut uv_handle_t, None);
      uv_close(bound_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    assert_fd_closed(listening_fd);
    assert_fd_closed(bound_fd);
  })
  .await;
}

/// `uv_listen` without a prior bind creates and binds an ephemeral socket,
/// and reports a real local port.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_listen_implicitly_binds() {
  run_test(async |runtime, uv_loop| {
    unsafe extern "C" fn noop_conn(_: *mut uv_stream_t, _: i32) {}
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      assert_ok(uv_listen(tcp_ptr as *mut uv_stream_t, 0, Some(noop_conn)));
    }
    assert!(unsafe { (*tcp_ptr).internal_listener.is_some() });
    let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
    let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
    unsafe {
      assert_ok(uv_tcp_getsockname(
        tcp_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      ));
    }
    let port = u16::from_be(unsafe { name.assume_init_ref().sin_port });
    assert_ne!(port, 0, "implicit bind must get an ephemeral port");

    unsafe {
      uv_close(tcp_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// `uv_accept` reports EAGAIN on an empty backlog and applies nodelay to an
/// accepted stream when the client requested it.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_accept_backlog_and_nodelay() {
  run_test(async |runtime, uv_loop| {
    let mut server = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let mut client = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let server_ptr = server.as_mut_ptr();
    let client_ptr = client.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);
      uv_tcp_init(uv_loop, client_ptr);
    }
    assert_eq!(
      unsafe {
        uv_accept(
          server_ptr as *mut uv_stream_t,
          client_ptr as *mut uv_stream_t,
        )
      },
      UV_EAGAIN
    );

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let peer = std::net::TcpStream::connect(addr).unwrap();
    let (accepted, _) = listener.accept().unwrap();
    accepted.set_nonblocking(true).unwrap();
    let stream = tokio::net::TcpStream::from_std(accepted).unwrap();
    unsafe {
      (*server_ptr).internal_backlog.push_back(stream);
      (*client_ptr).internal_nodelay = true;
      assert_ok(uv_accept(
        server_ptr as *mut uv_stream_t,
        client_ptr as *mut uv_stream_t,
      ));
    }
    assert!(unsafe {
      (*client_ptr)
        .internal_stream
        .as_ref()
        .unwrap()
        .nodelay()
        .unwrap()
    });

    unsafe {
      uv_close(client_ptr as *mut uv_handle_t, None);
      uv_close(server_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(peer);
  })
  .await;
}

/// `uv_tcp_reset` drops the stream (SO_LINGER=0 path) and is a no-op without
/// one; `uv_tcp_getpeername` reports the peer or ENOTCONN.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_reset_and_getpeername() {
  run_test(async |runtime, uv_loop| {
    // No stream: reset succeeds, peername reports ENOTCONN.
    let mut empty = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let empty_ptr = empty.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, empty_ptr);
      assert_ok(uv_tcp_reset(empty_ptr));
    }
    let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
    let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
    assert_eq!(
      unsafe {
        uv_tcp_getpeername(
          empty_ptr,
          name.as_mut_ptr() as *mut c_void,
          &mut namelen,
        )
      },
      UV_ENOTCONN
    );

    // Connected pair.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let peer = std::net::TcpStream::connect(addr).unwrap();
    let (accepted, _) = listener.accept().unwrap();
    accepted.set_nonblocking(true).unwrap();
    let stream = tokio::net::TcpStream::from_std(accepted).unwrap();
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
    }
    unsafe {
      (*tcp_ptr).internal_stream = Some(stream);
    }
    let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
    let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
    unsafe {
      assert_ok(uv_tcp_getpeername(
        tcp_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      ));
    }
    let peer_addr = u16::from_be(unsafe { name.assume_init_ref().sin_port });
    // The accepted stream's peer is the connecting socket's ephemeral port.
    assert_eq!(peer_addr, peer.local_addr().unwrap().port());
    unsafe {
      assert_ok(uv_tcp_reset(tcp_ptr));
    }
    assert!(unsafe { (*tcp_ptr).internal_stream.is_none() });
    assert_ok(unsafe { uv_tcp_reset(tcp_ptr) });

    unsafe {
      uv_close(empty_ptr as *mut uv_handle_t, None);
      uv_close(tcp_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(peer);
  })
  .await;
}

/// A failed connect fires its callback with a negative status and cancels
/// queued writes.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_connect_failure_cancels_queued_writes() {
  run_test(async |runtime, uv_loop| {
    // Reserve and release a port so connect is refused.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);

    let connect_status = Rc::new(Cell::new(0i32));
    let connect_ptr = Rc::into_raw(connect_status.clone());
    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      let cell = unsafe { Rc::from_raw((*req).data as *const Cell<i32>) };
      cell.set(status);
      let _ = Rc::into_raw(cell);
    }
    let write_status = Rc::new(Cell::new(0i32));
    let write_ptr = Rc::into_raw(write_status.clone());
    unsafe extern "C" fn on_write(req: *mut uv_write_t, status: i32) {
      let cell = unsafe { Rc::from_raw((*req).data as *const Cell<i32>) };
      cell.set(status);
      let _ = Rc::into_raw(cell);
    }

    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    let mut req = new_connect();
    let mut write_req = new_write();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      req.data = connect_ptr as *mut c_void;
      write_req.data = write_ptr as *mut c_void;
      (*tcp_ptr)
        .internal_write_queue
        .push_back(super::tcp::WritePending {
          req: &mut write_req,
          data: b"queued".to_vec(),
          offset: 0,
          iovecs: None,
          cb: Some(on_write),
          status: None,
        });
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), port as i32, addr.as_mut_ptr());
      assert_ok(uv_tcp_connect(
        &mut req,
        tcp_ptr,
        addr.as_ptr() as *const c_void,
        Some(on_connect),
      ));
    }

    for _ in 0..100 {
      tick(runtime).await;
      if connect_status.get() != 0 {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert_eq!(connect_status.get(), UV_ECONNREFUSED);
    assert_eq!(write_status.get(), UV_ECANCELED);
    assert!(unsafe { (*tcp_ptr).internal_write_queue.is_empty() });

    unsafe {
      uv_close(tcp_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(unsafe { Rc::from_raw(connect_ptr) });
    drop(unsafe { Rc::from_raw(write_ptr) });
  })
  .await;
}

/// Exercises the TCP read poll loop: ENOBUFS on a null alloc buffer, a data
/// read followed by WouldBlock, and EOF once the peer closes.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tcp_poll_read_eobufs_would_block_and_eof() {
  use std::cell::RefCell;
  use std::os::unix::io::AsRawFd;

  run_test(async |runtime, uv_loop| {
    unsafe extern "C" fn alloc_cb(
      _handle: *mut uv_handle_t,
      suggested_size: usize,
      buf: *mut uv_buf_t,
    ) {
      unsafe {
        (*buf).base = libc::malloc(suggested_size) as *mut c_char;
        (*buf).len = suggested_size;
      }
    }
    unsafe extern "C" fn null_alloc_cb(
      _handle: *mut uv_handle_t,
      _suggested_size: usize,
      buf: *mut uv_buf_t,
    ) {
      unsafe {
        (*buf).base = std::ptr::null_mut();
        (*buf).len = 0;
      }
    }
    unsafe extern "C" fn enobufs_cb(
      stream: *mut uv_stream_t,
      nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        assert!((*buf).base.is_null());
        let cell = Rc::from_raw((*stream).data as *const Cell<isize>);
        cell.set(nread);
        let _ = Rc::into_raw(cell);
      }
    }
    unsafe extern "C" fn read_cb(
      stream: *mut uv_stream_t,
      nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        if !(*buf).base.is_null() {
          libc::free((*buf).base as *mut c_void);
        }
        let list = Rc::from_raw((*stream).data as *const RefCell<Vec<isize>>);
        list.borrow_mut().push(nread);
        let _ = Rc::into_raw(list);
      }
    }

    // --- server, client, accepted handles on the heap ---
    let server_ptr = Box::into_raw(Box::new(new_tcp()));
    let client_ptr = Box::into_raw(Box::new(new_tcp()));
    let accepted_ptr = Box::into_raw(Box::new(new_tcp()));
    unsafe {
      uv_tcp_init(uv_loop, server_ptr);
      uv_tcp_init(uv_loop, client_ptr);
      uv_tcp_init(uv_loop, accepted_ptr);
    }

    unsafe extern "C" fn on_connection(_: *mut uv_stream_t, status: i32) {
      assert_eq!(status, 0);
    }
    unsafe extern "C" fn on_connect(req: *mut uv_connect_t, status: i32) {
      let cell = unsafe { Rc::from_raw((*req).data as *const Cell<i32>) };
      cell.set(status);
      let _ = Rc::into_raw(cell);
    }

    let connected = Rc::new(Cell::new(i32::MIN));
    let connected_raw = Rc::into_raw(connected.clone());
    let mut req = new_connect();
    let port: u16;
    unsafe {
      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      let ip = std::ffi::CString::new("127.0.0.1").unwrap();
      uv_ip4_addr(ip.as_ptr(), 0, addr.as_mut_ptr());
      assert_ok(uv_tcp_bind(
        server_ptr,
        addr.as_ptr() as *const c_void,
        0,
        0,
      ));
      assert_ok(uv_listen(
        server_ptr as *mut uv_stream_t,
        16,
        Some(on_connection),
      ));
      let mut name = std::mem::MaybeUninit::<sockaddr_in>::zeroed();
      let mut namelen = std::mem::size_of::<sockaddr_in>() as i32;
      uv_tcp_getsockname(
        server_ptr,
        name.as_mut_ptr() as *mut c_void,
        &mut namelen,
      );
      port = u16::from_be(name.assume_init_ref().sin_port);

      let mut addr = std::mem::MaybeUninit::<sockaddr_in>::uninit();
      uv_ip4_addr(ip.as_ptr(), port as i32, addr.as_mut_ptr());
      req.data = connected_raw as *mut c_void;
      assert_ok(uv_tcp_connect(
        &mut req,
        client_ptr,
        addr.as_ptr() as *const c_void,
        Some(on_connect),
      ));
    }

    for _ in 0..100 {
      tick(runtime).await;
      if connected.get() != i32::MIN {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert_eq!(connected.get(), 0);
    assert!(unsafe { (*client_ptr).internal_stream.is_some() });

    // Let the listener accept into the backlog, then accept.
    for _ in 0..100 {
      tick(runtime).await;
      if !unsafe { (*server_ptr).internal_backlog.is_empty() } {
        break;
      }
      tokio::task::yield_now().await;
    }
    unsafe {
      assert_ok(uv_accept(
        server_ptr as *mut uv_stream_t,
        accepted_ptr as *mut uv_stream_t,
      ));
    }

    // Phase 1: a null alloc buffer reports ENOBUFS.
    let eobufs = Rc::new(Cell::new(0isize));
    let eobufs_raw = Rc::into_raw(eobufs.clone());
    unsafe {
      let accepted_stream = accepted_ptr as *mut uv_stream_t;
      (*accepted_stream).data = eobufs_raw as *mut c_void;
      assert_ok(uv_read_start(
        accepted_ptr as *mut uv_stream_t,
        Some(null_alloc_cb),
        Some(enobufs_cb),
      ));
    }
    for _ in 0..100 {
      tick(runtime).await;
      if eobufs.get() != 0 {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert_eq!(eobufs.get(), UV_ENOBUFS as isize);
    unsafe {
      uv_read_stop(accepted_ptr as *mut uv_stream_t);
    }

    // Phase 2: read real data, then observe WouldBlock, then EOF.
    let reads = Rc::new(RefCell::new(Vec::<isize>::new()));
    let reads_raw = Rc::into_raw(reads.clone());
    unsafe {
      let accepted_stream = accepted_ptr as *mut uv_stream_t;
      (*accepted_stream).data = reads_raw as *mut c_void;
      assert_ok(uv_read_start(
        accepted_ptr as *mut uv_stream_t,
        Some(alloc_cb),
        Some(read_cb),
      ));
    }

    // Write from the client's stream, waiting for writability.
    let mut wrote = false;
    for _ in 0..100 {
      let stream = unsafe { (*client_ptr).internal_stream.as_ref().unwrap() };
      if stream.writable().await.is_err() {
        break;
      }
      match stream.try_write(b"hi") {
        Ok(n) => {
          assert_eq!(n, 2);
          wrote = true;
          break;
        }
        Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
          tokio::task::yield_now().await;
        }
        Err(e) => panic!("client write failed: {e}"),
      }
    }
    assert!(wrote, "client should write the payload");
    let _ =
      unsafe { (*client_ptr).internal_stream.as_ref().unwrap().as_raw_fd() };

    for _ in 0..100 {
      tick(runtime).await;
      if reads.borrow().contains(&2) {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert!(
      reads.borrow().contains(&2),
      "read callback should see the payload: {:?}",
      reads.borrow()
    );
    // The same poll iteration loops again and reports WouldBlock (nread=0).
    for _ in 0..100 {
      tick(runtime).await;
      if reads.borrow().contains(&0) {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert!(
      reads.borrow().contains(&0),
      "WouldBlock should free the buffer with nread=0: {:?}",
      reads.borrow()
    );

    // Closing the client sends FIN; the next read reports EOF.
    unsafe {
      uv_close(client_ptr as *mut uv_handle_t, None);
    }
    for _ in 0..100 {
      tick(runtime).await;
      if reads.borrow().last() == Some(&(UV_EOF as isize)) {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert_eq!(reads.borrow().last(), Some(&(UV_EOF as isize)));
    assert!(!unsafe { (*accepted_ptr).internal_reading });

    unsafe {
      uv_close(accepted_ptr as *mut uv_handle_t, None);
      uv_close(server_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(unsafe { Box::from_raw(server_ptr) });
    drop(unsafe { Box::from_raw(accepted_ptr) });
    drop(unsafe { Box::from_raw(client_ptr) });
    drop(unsafe { Rc::from_raw(connected_raw) });
    drop(unsafe { Rc::from_raw(eobufs_raw) });
    drop(unsafe { Rc::from_raw(reads_raw) });
  })
  .await;
}

// ========== Stream dispatch and write helpers ==========

/// `uv_read_start`/`uv_read_stop` dispatch to pipe handles and validate TCP
/// callback/closing arguments.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn stream_read_start_stop_dispatch() {
  run_test(async |runtime, uv_loop| {
    unsafe extern "C" fn noop_alloc(
      _handle: *mut uv_handle_t,
      _suggested_size: usize,
      buf: *mut uv_buf_t,
    ) {
      unsafe {
        (*buf).base = std::ptr::null_mut();
        (*buf).len = 0;
      }
    }
    unsafe extern "C" fn noop_read(
      _stream: *mut uv_stream_t,
      _nread: isize,
      _buf: *const uv_buf_t,
    ) {
    }

    // Pipe dispatch.
    let mut fds = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(fds.as_mut_ptr()) }, 0);
    let _write_guard = FdGuard(fds[1]);
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_ok(pipe::uv_pipe_open(&mut pipe, fds[0]));
      assert_ok(uv_read_start(
        &mut pipe as *mut uv_pipe_t as *mut uv_stream_t,
        Some(noop_alloc),
        Some(noop_read),
      ));
    }
    assert!(pipe.internal_reading);
    unsafe {
      assert_ok(uv_read_stop(
        &mut pipe as *mut uv_pipe_t as *mut uv_stream_t,
      ));
    }
    assert!(!pipe.internal_reading);

    // TCP argument validation.
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      let stream = tcp_ptr as *mut uv_stream_t;
      assert_eq!(uv_read_start(stream, None, Some(noop_read)), UV_EINVAL);
      assert_eq!(uv_read_start(stream, Some(noop_alloc), None), UV_EINVAL);
      (*stream).flags |= UV_HANDLE_CLOSING;
      assert_eq!(
        uv_read_start(stream, Some(noop_alloc), Some(noop_read)),
        UV_EINVAL
      );
      (*stream).flags &= !UV_HANDLE_CLOSING;
      assert_ok(uv_read_start(stream, Some(noop_alloc), Some(noop_read)));
      assert!((*tcp_ptr).internal_reading);
      assert_ok(uv_read_stop(stream));
      assert!(!(*tcp_ptr).internal_reading);
      assert!((*tcp_ptr).internal_alloc_cb.is_none());
      assert!((*tcp_ptr).internal_read_cb.is_none());
    }

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(tcp_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// `uv_stream_set_blocking` toggles O_NONBLOCK on the stream fd and reports
/// EBADF / raw errno on failure.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn stream_set_blocking_toggles_fd_flag() {
  run_test(async |runtime, uv_loop| {
    // No fd at all.
    let mut empty = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let empty_ptr = empty.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, empty_ptr);
      assert_eq!(
        uv_stream_set_blocking(empty_ptr as *mut uv_stream_t, 1),
        UV_EBADF
      );
    }

    let fd = unsafe { libc::socket(libc::AF_INET, libc::SOCK_STREAM, 0) };
    assert!(fd >= 0);
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      (*tcp_ptr).internal_fd = Some(fd);
      // Start non-blocking, then switch to blocking and back.
      let flags = libc::fcntl(fd, libc::F_GETFL);
      libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK);
      assert_ok(uv_stream_set_blocking(tcp_ptr as *mut uv_stream_t, 1));
      assert_eq!(libc::fcntl(fd, libc::F_GETFL) & libc::O_NONBLOCK, 0);
      assert_ok(uv_stream_set_blocking(tcp_ptr as *mut uv_stream_t, 0));
      assert_ne!(libc::fcntl(fd, libc::F_GETFL) & libc::O_NONBLOCK, 0);
      // Already in the requested state: the F_SETFL branch is skipped.
      assert_ok(uv_stream_set_blocking(tcp_ptr as *mut uv_stream_t, 0));

      // A closed fd makes F_GETFL fail with the raw errno.
      let closed = libc::socket(libc::AF_INET, libc::SOCK_STREAM, 0);
      libc::close(closed);
      (*tcp_ptr).internal_fd = Some(closed);
      assert_eq!(
        uv_stream_set_blocking(tcp_ptr as *mut uv_stream_t, 0),
        -libc::EBADF
      );

      libc::close(fd);
      (*tcp_ptr).internal_fd = None;
      uv_close(tcp_ptr as *mut uv_handle_t, None);
    }

    // TTY streams use their own fd field; a pty is a valid target.
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);
    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
      let tty_fd = (*tty_ptr).internal_fd;
      assert!(tty_fd >= 0);
      assert_ok(uv_stream_set_blocking(tty_ptr as *mut uv_stream_t, 0));
      assert_ne!(libc::fcntl(tty_fd, libc::F_GETFL) & libc::O_NONBLOCK, 0);
      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// `uv_try_writev` dispatches to the TCP, pipe and TTY write paths.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn stream_try_writev_dispatches_by_type() {
  use std::io::Read;

  run_test(async |runtime, uv_loop| {
    // TCP: true scatter-gather.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let mut peer = std::net::TcpStream::connect(addr).unwrap();
    let (accepted, _) = listener.accept().unwrap();
    accepted.set_nonblocking(true).unwrap();
    let stream = tokio::net::TcpStream::from_std(accepted).unwrap();
    {
      stream.writable().await.unwrap();
    }
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      (*tcp_ptr).internal_stream = Some(stream);
      let slices = [std::io::IoSlice::new(b"ab"), std::io::IoSlice::new(b"cd")];
      assert_eq!(uv_try_writev(tcp_ptr as *mut uv_stream_t, &slices), 4);
    }
    peer
      .set_read_timeout(Some(std::time::Duration::from_secs(5)))
      .unwrap();
    let mut got = [0u8; 8];
    assert_eq!(peer.read(&mut got).unwrap(), 4);
    assert_eq!(&got[..4], b"abcd");

    // Queue present -> EAGAIN.
    unsafe {
      (*tcp_ptr)
        .internal_write_queue
        .push_back(super::tcp::WritePending {
          req: std::ptr::null_mut(),
          data: Vec::new(),
          offset: 0,
          iovecs: None,
          cb: None,
          status: None,
        });
    }
    assert_eq!(
      unsafe {
        uv_try_writev(
          tcp_ptr as *mut uv_stream_t,
          &[std::io::IoSlice::new(b"x")],
        )
      },
      UV_EAGAIN
    );
    unsafe {
      (*tcp_ptr).internal_write_queue.clear();
    }

    // Pipe dispatch.
    let mut fds = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(fds.as_mut_ptr()) }, 0);
    let read_fd = fds[0];
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_ok(pipe::uv_pipe_open(&mut pipe, fds[1]));
    }
    let slices = [std::io::IoSlice::new(b"xy"), std::io::IoSlice::new(b"z")];
    assert_eq!(
      unsafe {
        uv_try_writev(&mut pipe as *mut uv_pipe_t as *mut uv_stream_t, &slices)
      },
      3
    );
    let mut got = [0u8; 8];
    let n = unsafe {
      libc::read(read_fd, got.as_mut_ptr() as *mut c_void, got.len())
    };
    assert_eq!(n, 3);
    assert_eq!(&got[..3], b"xyz");

    // TTY dispatch.
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);
    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
    }
    assert_eq!(
      unsafe {
        uv_try_writev(
          tty_ptr as *mut uv_stream_t,
          &[std::io::IoSlice::new(b"t")],
        )
      },
      1
    );

    unsafe {
      uv_close(tcp_ptr as *mut uv_handle_t, None);
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(tty_ptr as *mut uv_handle_t, None);
      libc::close(read_fd);
    }
    tick(runtime).await;
    drop(peer);
  })
  .await;
}

/// `uv_write` on a pipe collects buffers (skipping null/empty), writes
/// synchronously, and defers its callback.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn stream_uv_write_pipe_and_collect_bufs() {
  run_test(async |runtime, uv_loop| {
    let status = Rc::new(Cell::new(0i32));
    let status_ptr = Rc::into_raw(status.clone());
    unsafe extern "C" fn write_cb(req: *mut uv_write_t, status: i32) {
      let cell = unsafe { Rc::from_raw((*req).data as *const Cell<i32>) };
      cell.set(status);
      let _ = Rc::into_raw(cell);
    }

    let mut fds = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(fds.as_mut_ptr()) }, 0);
    let read_fd = fds[0];
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_ok(pipe::uv_pipe_open(&mut pipe, fds[1]));
    }

    let mut req = new_write();
    req.data = status_ptr as *mut c_void;
    let part = b"he";
    let rest = b"llo";
    // A null buffer and a zero-length buffer must both be skipped.
    let bufs = [
      uv_buf_t {
        base: part.as_ptr() as *mut c_char,
        len: part.len(),
      },
      uv_buf_t {
        base: std::ptr::null_mut(),
        len: 5,
      },
      uv_buf_t {
        base: rest.as_ptr() as *mut c_char,
        len: 0,
      },
      uv_buf_t {
        base: rest.as_ptr() as *mut c_char,
        len: rest.len(),
      },
    ];
    unsafe {
      assert_ok(uv_write(
        &mut req,
        &mut pipe as *mut uv_pipe_t as *mut uv_stream_t,
        bufs.as_ptr(),
        bufs.len() as u32,
        Some(write_cb),
      ));
    }
    assert_eq!(pipe.internal_write_queue.len(), 1);
    assert_eq!(pipe.internal_write_queue[0].status, Some(0));

    let mut got = [0u8; 8];
    let n = unsafe {
      libc::read(read_fd, got.as_mut_ptr() as *mut c_void, got.len())
    };
    assert_eq!(n, 5);
    assert_eq!(&got[..5], b"hello");

    // Callback is deferred to the event loop.
    assert_eq!(status.get(), 0);
    tick(runtime).await;
    assert_eq!(status.get(), 0);

    // TCP without a stream rejects the write with EBADF.
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      assert_eq!(
        uv_write(
          &mut req,
          tcp_ptr as *mut uv_stream_t,
          bufs.as_ptr(),
          1,
          None,
        ),
        UV_EBADF
      );
    }

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
      uv_close(tcp_ptr as *mut uv_handle_t, None);
      libc::close(read_fd);
    }
    tick(runtime).await;
    drop(unsafe { Rc::from_raw(status_ptr) });
  })
  .await;
}

/// Writing through a pipe whose fd was opened without an AsyncFd creates one
/// lazily as a safety net.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn stream_uv_write_pipe_creates_async_fd() {
  run_test(async |runtime, uv_loop| {
    let mut fds = [0i32; 2];
    assert_eq!(
      unsafe {
        libc::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, fds.as_mut_ptr())
      },
      0
    );
    let peer = FdGuard(fds[0]);
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      // open_listener records the fd without registering an AsyncFd.
      assert_ok(pipe::uv_pipe_open_listener(&mut pipe, fds[1]));
    }
    assert!(pipe.internal_async_fd.is_none());

    let data = b"payload";
    let buf = uv_buf_t {
      base: data.as_ptr() as *mut c_char,
      len: data.len(),
    };
    let mut req = new_write();
    unsafe {
      assert_ok(uv_write(
        &mut req,
        &mut pipe as *mut uv_pipe_t as *mut uv_stream_t,
        &buf,
        1,
        None,
      ));
    }
    assert!(
      pipe.internal_async_fd.is_some(),
      "write_pipe must register an AsyncFd when none exists"
    );

    unsafe {
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(peer);
  })
  .await;
}

/// `uv_write_owned`, `uv_write_owned_tcp` and `uv_writev_owned` dispatch by
/// handle type and reject handles without a stream.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn stream_owned_write_dispatch() {
  use std::io::Read;

  run_test(async |runtime, uv_loop| {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let mut peer = std::net::TcpStream::connect(addr).unwrap();
    let (accepted, _) = listener.accept().unwrap();
    accepted.set_nonblocking(true).unwrap();
    let stream = tokio::net::TcpStream::from_std(accepted).unwrap();
    let mut tcp = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let tcp_ptr = tcp.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, tcp_ptr);
      (*tcp_ptr).internal_stream = Some(stream);
    }
    unsafe {
      (*tcp_ptr)
        .internal_stream
        .as_ref()
        .unwrap()
        .writable()
        .await
        .unwrap()
    };

    let mut req = new_write();
    unsafe {
      assert_ok(uv_write_owned_tcp(&mut req, tcp_ptr, b"one".to_vec(), None));
    }
    assert_eq!(
      unsafe { (*tcp_ptr).internal_write_queue.front().unwrap().offset },
      3
    );

    peer
      .set_read_timeout(Some(std::time::Duration::from_secs(5)))
      .unwrap();
    let mut got = [0u8; 16];
    assert_eq!(peer.read(&mut got).unwrap(), 3);
    assert_eq!(&got[..3], b"one");
    // Let the poll loop retire the queued (already written) entry.
    tick(runtime).await;

    // `uv_write_owned` on TCP takes the TCP shortcut.
    unsafe {
      assert_ok(uv_write_owned(
        &mut req,
        tcp_ptr as *mut uv_stream_t,
        b"two".to_vec(),
        None,
      ));
    }
    assert_eq!(peer.read(&mut got).unwrap(), 3);
    assert_eq!(&got[..3], b"two");
    tick(runtime).await;

    // `uv_writev_owned` on TCP keeps the scatter-gather layout.
    let a = b"fo".to_vec();
    let b = b"ur".to_vec();
    let mut bufs: smallvec::SmallVec<[uv_buf_t; 4]> = smallvec::SmallVec::new();
    bufs.push(uv_buf_t {
      base: a.as_ptr() as *mut c_char,
      len: a.len(),
    });
    bufs.push(uv_buf_t {
      base: b.as_ptr() as *mut c_char,
      len: b.len(),
    });
    unsafe {
      assert_ok(uv_writev_owned(
        &mut req,
        tcp_ptr as *mut uv_stream_t,
        bufs,
        None,
      ));
    }
    assert_eq!(peer.read(&mut got).unwrap(), 4);
    assert_eq!(&got[..4], b"four");
    tick(runtime).await;

    // A handle with no stream rejects owned writes.
    let mut empty = std::mem::MaybeUninit::<uv_tcp_t>::uninit();
    let empty_ptr = empty.as_mut_ptr();
    unsafe {
      uv_tcp_init(uv_loop, empty_ptr);
      assert_eq!(
        uv_write_owned_tcp(&mut req, empty_ptr, b"x".to_vec(), None),
        UV_EBADF
      );
    }

    // Pipe handles go through the non-TCP fallback of both owned APIs.
    let mut fds = [0i32; 2];
    assert_eq!(unsafe { libc::pipe(fds.as_mut_ptr()) }, 0);
    let read_fd = fds[0];
    let mut pipe = new_pipe(false);
    unsafe {
      assert_ok(pipe::uv_pipe_init(uv_loop, &mut pipe, 0));
      assert_ok(pipe::uv_pipe_open(&mut pipe, fds[1]));
      assert_ok(uv_write_owned(
        &mut req,
        &mut pipe as *mut uv_pipe_t as *mut uv_stream_t,
        b"lo".to_vec(),
        None,
      ));
    }
    // Drain the first pipe write so the next one can write synchronously.
    tick(runtime).await;
    unsafe {
      assert_ok(uv_writev_owned(
        &mut req,
        &mut pipe as *mut uv_pipe_t as *mut uv_stream_t,
        {
          let mut b: smallvec::SmallVec<[uv_buf_t; 4]> =
            smallvec::SmallVec::new();
          b.push(uv_buf_t {
            base: b"op".as_ptr() as *mut c_char,
            len: 2,
          });
          b
        },
        None,
      ));
    }
    tick(runtime).await;
    let mut got = [0u8; 8];
    let n = unsafe {
      libc::read(read_fd, got.as_mut_ptr() as *mut c_void, got.len())
    };
    assert_eq!(n, 4);
    assert_eq!(&got[..4], b"loop");

    unsafe {
      uv_close(tcp_ptr as *mut uv_handle_t, None);
      uv_close(empty_ptr as *mut uv_handle_t, None);
      uv_close(&mut pipe as *mut uv_pipe_t as *mut uv_handle_t, None);
      libc::close(read_fd);
    }
    tick(runtime).await;
    drop(peer);
  })
  .await;
}

// ========== TTY accessors, modes and stream errors ==========

/// `uv_tty_get_winsize` surfaces ioctl errno, and the vterm-state helpers
/// report the Unix no-op/ENOTSUP contract.
#[cfg(unix)]
#[test]
fn tty_winsize_error_and_vterm_state() {
  let mut tty = new_tty();
  tty.internal_fd = -1;
  let mut width: c_int = 0;
  let mut height: c_int = 0;
  assert_eq!(
    unsafe { uv_tty_get_winsize(&mut tty, &mut width, &mut height) },
    -libc::EBADF
  );

  // No-op setter and unsupported getter on Unix.
  uv_tty_set_vterm_state(uv_tty_vtermstate_t::UV_TTY_SUPPORTED);
  let mut state = uv_tty_vtermstate_t::UV_TTY_SUPPORTED;
  assert_eq!(uv_tty_get_vterm_state(&mut state), UV_ENOTSUP);
}

/// `UV_TTY_MODE_RAW_VT` is treated as RAW on Unix, and switching modes
/// without a saved original termios re-queries it.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_set_mode_raw_vt_and_missing_orig() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);
    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
      assert_eq!((*tty_ptr).mode, uv_tty_mode_t::UV_TTY_MODE_NORMAL);
      assert_ok(uv_tty_set_mode(tty_ptr, uv_tty_mode_t::UV_TTY_MODE_RAW_VT));
      assert_eq!((*tty_ptr).mode, uv_tty_mode_t::UV_TTY_MODE_RAW);
      assert!((*tty_ptr).internal_orig_termios.is_some());

      // Pretend the saved termios was lost while remaining in RAW; the
      // next non-normal transition re-queries the terminal.
      (*tty_ptr).internal_orig_termios = None;
      assert_ok(uv_tty_set_mode(tty_ptr, uv_tty_mode_t::UV_TTY_MODE_IO));
      assert_eq!((*tty_ptr).mode, uv_tty_mode_t::UV_TTY_MODE_IO);
      assert!((*tty_ptr).internal_orig_termios.is_none());

      // Restore the process terminal state recorded globally while the
      // descriptor is still open.
      assert_ok(uv_tty_reset_mode());
      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// `read_start_tty` rejects missing callbacks, closing handles and duplicate
/// starts; `read_stop_tty` clears the callbacks.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_read_start_validation() {
  run_test(async |runtime, uv_loop| {
    unsafe extern "C" fn alloc_cb(
      _handle: *mut uv_handle_t,
      _suggested_size: usize,
      buf: *mut uv_buf_t,
    ) {
      unsafe {
        (*buf).base = std::ptr::null_mut();
        (*buf).len = 0;
      }
    }
    unsafe extern "C" fn read_cb(
      _stream: *mut uv_stream_t,
      _nread: isize,
      _buf: *const uv_buf_t,
    ) {
    }

    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);
    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
      let stream = tty_ptr as *mut uv_stream_t;
      assert_eq!(uv_read_start(stream, None, Some(read_cb)), UV_EINVAL);
      assert_eq!(uv_read_start(stream, Some(alloc_cb), None), UV_EINVAL);
      (*stream).flags |= UV_HANDLE_CLOSING;
      assert_eq!(
        uv_read_start(stream, Some(alloc_cb), Some(read_cb)),
        UV_EINVAL
      );
      (*stream).flags &= !UV_HANDLE_CLOSING;

      assert_ok(uv_read_start(stream, Some(alloc_cb), Some(read_cb)));
      assert_eq!(
        uv_read_start(stream, Some(alloc_cb), Some(read_cb)),
        UV_EALREADY
      );
      assert_ok(uv_read_stop(stream));
    }
    assert!(!unsafe { (*tty_ptr).internal_reading });
    assert!(unsafe { (*tty_ptr).internal_alloc_cb.is_none() });
    assert!(unsafe { (*tty_ptr).internal_read_cb.is_none() });

    unsafe {
      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// `shutdown_tty` rejects closing/already-shutting-down handles and completes
/// once the write queue is empty.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_shutdown_errors_and_completion() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);
    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
    }
    let stream = tty_ptr as *mut uv_stream_t;

    let status = Rc::new(Cell::new(-1i32));
    let status_ptr = Rc::into_raw(status.clone());
    unsafe extern "C" fn shutdown_cb(req: *mut uv_shutdown_t, status: i32) {
      let cell = unsafe { Rc::from_raw((*req).data as *const Cell<i32>) };
      cell.set(status);
      let _ = Rc::into_raw(cell);
    }

    let mut req = new_shutdown();
    req.data = status_ptr as *mut c_void;
    unsafe {
      (*stream).flags |= UV_HANDLE_CLOSING;
      assert_eq!(
        uv_shutdown(&mut req, stream, Some(shutdown_cb)),
        UV_ENOTCONN
      );
      (*stream).flags &= !UV_HANDLE_CLOSING;
      assert_ok(uv_shutdown(&mut req, stream, Some(shutdown_cb)));
      assert_eq!(
        uv_shutdown(&mut req, stream, Some(shutdown_cb)),
        UV_EALREADY
      );
    }
    for _ in 0..100 {
      tick(runtime).await;
      if unsafe { (*tty_ptr).internal_shutdown.is_none() } {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert!(unsafe { (*tty_ptr).internal_shutdown.is_none() });
    assert_eq!(status.get(), 0);

    unsafe {
      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(unsafe { Rc::from_raw(status_ptr) });
  })
  .await;
}

/// `uv_write` on a TTY appends behind a queued write, handles empty
/// single/multi buffers, and writes multi-buffer payloads.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_write_variants() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    let _fdm_guard = FdGuard(fdm);
    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
    }
    let stream = tty_ptr as *mut uv_stream_t;
    let a = b"ab";
    let b = b"cd";
    let mut req1 = new_write();
    let buf_a = uv_buf_t {
      base: a.as_ptr() as *mut c_char,
      len: a.len(),
    };
    let buf_b = uv_buf_t {
      base: b.as_ptr() as *mut c_char,
      len: b.len(),
    };
    let null_buf = uv_buf_t {
      base: std::ptr::null_mut(),
      len: 0,
    };

    unsafe {
      // Single buffer, empty queue: completes synchronously (status 0).
      assert_ok(uv_write(&mut req1, stream, &buf_a, 1, None));
    }
    assert_eq!(unsafe { (*tty_ptr).internal_write_queue.len() }, 1);
    assert_eq!(
      unsafe { (&(*tty_ptr).internal_write_queue)[0].status },
      Some(0)
    );
    // A queued write makes try_write report EAGAIN.
    assert_eq!(unsafe { uv_try_write(stream, b"x") }, UV_EAGAIN);

    // Queue is non-empty: the next write is appended in the fast path.
    let mut req2 = new_write();
    unsafe {
      assert_ok(uv_write(&mut req2, stream, &null_buf, 1, None));
    }
    assert_eq!(unsafe { (*tty_ptr).internal_write_queue.len() }, 2);
    tick(runtime).await;
    assert!(unsafe { (*tty_ptr).internal_write_queue.is_empty() });

    // Empty single buffer on an empty queue.
    let mut req3 = new_write();
    unsafe {
      assert_ok(uv_write(&mut req3, stream, &null_buf, 1, None));
    }
    assert_eq!(
      unsafe { (*tty_ptr).internal_write_queue.back().unwrap().status },
      Some(0)
    );
    tick(runtime).await;

    // Multi-buffer write.
    let mut req4 = new_write();
    let multi = [buf_a, buf_b];
    unsafe {
      assert_ok(uv_write(
        &mut req4,
        stream,
        multi.as_ptr(),
        multi.len() as u32,
        None,
      ));
    }
    assert_eq!(
      unsafe { (*tty_ptr).internal_write_queue.back().unwrap().status },
      Some(0)
    );
    tick(runtime).await;

    // Multi-buffer write where every buffer is empty.
    let mut req5 = new_write();
    let empties = [
      uv_buf_t {
        base: std::ptr::null_mut(),
        len: 0,
      },
      uv_buf_t {
        base: std::ptr::null_mut(),
        len: 0,
      },
    ];
    unsafe {
      assert_ok(uv_write(
        &mut req5,
        stream,
        empties.as_ptr(),
        empties.len() as u32,
        None,
      ));
    }
    assert_eq!(
      unsafe { (*tty_ptr).internal_write_queue.back().unwrap().status },
      Some(0)
    );
    tick(runtime).await;

    unsafe {
      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
  })
  .await;
}

/// The TTY read poll reports ENOBUFS for a null alloc, then reads data and
/// reports WouldBlock; closing the master surfaces a read error.
#[cfg(unix)]
#[tokio::test(flavor = "current_thread")]
async fn tty_poll_read_eobufs_would_block_and_error() {
  run_test(async |runtime, uv_loop| {
    let (fdm, fds) = unsafe { open_pty_pair() };
    unsafe {
      // Raw mode so master writes are delivered verbatim.
      let mut term: libc::termios = std::mem::zeroed();
      libc::tcgetattr(fds, &mut term);
      libc::cfmakeraw(&mut term);
      libc::tcsetattr(fds, libc::TCSANOW, &term);
    }
    let mut tty = std::mem::MaybeUninit::<uv_tty_t>::uninit();
    let tty_ptr = tty.as_mut_ptr();
    unsafe {
      assert_ok(uv_tty_init(uv_loop, tty_ptr, fds, 0));
    }
    let stream = tty_ptr as *mut uv_stream_t;

    unsafe extern "C" fn null_alloc(
      _handle: *mut uv_handle_t,
      _suggested_size: usize,
      buf: *mut uv_buf_t,
    ) {
      unsafe {
        (*buf).base = std::ptr::null_mut();
        (*buf).len = 0;
      }
    }
    let eobufs = Rc::new(Cell::new(0isize));
    let eobufs_raw = Rc::into_raw(eobufs.clone());
    unsafe extern "C" fn eobufs_cb(
      stream: *mut uv_stream_t,
      nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        assert!((*buf).base.is_null());
        let cell = Rc::from_raw((*stream).data as *const Cell<isize>);
        cell.set(nread);
        let _ = Rc::into_raw(cell);
      }
    }

    // Data available, but alloc returns null -> ENOBUFS.
    unsafe {
      (*stream).data = eobufs_raw as *mut c_void;
      libc::write(fdm, b"A".as_ptr() as *const _, 1);
      assert_ok(uv_read_start(stream, Some(null_alloc), Some(eobufs_cb)));
    }
    for _ in 0..100 {
      tick(runtime).await;
      if eobufs.get() != 0 {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert_eq!(eobufs.get(), UV_ENOBUFS as isize);
    unsafe {
      uv_read_stop(stream);
    }

    // Normal read: one data callback then WouldBlock (nread=0).
    let reads = Rc::new(std::cell::RefCell::new(Vec::<isize>::new()));
    let reads_raw = Rc::into_raw(reads.clone());
    unsafe extern "C" fn alloc_cb(
      _handle: *mut uv_handle_t,
      size: usize,
      buf: *mut uv_buf_t,
    ) {
      unsafe {
        (*buf).base = libc::malloc(size) as *mut c_char;
        (*buf).len = size;
      }
    }
    unsafe extern "C" fn read_cb(
      stream: *mut uv_stream_t,
      nread: isize,
      buf: *const uv_buf_t,
    ) {
      unsafe {
        if !(*buf).base.is_null() {
          libc::free((*buf).base as *mut c_void);
        }
        let list =
          Rc::from_raw((*stream).data as *const std::cell::RefCell<Vec<isize>>);
        list.borrow_mut().push(nread);
        let _ = Rc::into_raw(list);
      }
    }
    unsafe {
      (*stream).data = reads_raw as *mut c_void;
      libc::write(fdm, b"B".as_ptr() as *const _, 1);
      assert_ok(uv_read_start(stream, Some(alloc_cb), Some(read_cb)));
    }
    for _ in 0..100 {
      tick(runtime).await;
      if reads.borrow().iter().any(|&n| n > 0) {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert!(
      reads.borrow().iter().any(|&n| n > 0),
      "expected a positive read: {:?}",
      reads.borrow()
    );
    for _ in 0..100 {
      tick(runtime).await;
      if reads.borrow().contains(&0) {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert!(
      reads.borrow().contains(&0),
      "WouldBlock should free the buffer with nread=0: {:?}",
      reads.borrow()
    );

    // Closing the master makes the next read fail rather than return EOF.
    unsafe {
      libc::close(fdm);
    }
    for _ in 0..100 {
      tick(runtime).await;
      if reads.borrow().iter().any(|&n| n < 0)
        && !unsafe { (*tty_ptr).internal_reading }
      {
        break;
      }
      tokio::task::yield_now().await;
    }
    assert!(
      reads.borrow().iter().any(|&n| n < 0),
      "expected a read error after closing the master: {:?}",
      reads.borrow()
    );
    assert!(!unsafe { (*tty_ptr).internal_reading });

    unsafe {
      uv_close(tty_ptr as *mut uv_handle_t, None);
    }
    tick(runtime).await;
    drop(unsafe { Rc::from_raw(eobufs_raw) });
    drop(unsafe { Rc::from_raw(reads_raw) });
  })
  .await;
}
