// Copyright 2018-2026 the Deno authors. MIT license.

//! Enumeration of the network interfaces that are up and have an IP address.

use std::io;
use std::net::IpAddr;

#[derive(Clone, Debug)]
pub struct Interface {
  pub name: String,
  pub mac: [u8; 6],
  pub address: IpAddr,
  pub scope_id: Option<u32>,
  pub netmask: IpAddr,
}

#[cfg(unix)]
pub fn up() -> io::Result<Vec<Interface>> {
  use nix::ifaddrs::getifaddrs;

  let all: Vec<_> = getifaddrs().map_err(io::Error::from)?.collect();

  // Caveats, shared with the `netif` crate this replaces:
  // - There is one entry per address, in `getifaddrs` order, and nothing is
  //   filtered on IFF_UP, IFF_RUNNING or loopback (despite the name `up`).
  // - The MAC comes from the link-layer entry with the same name. Entries
  //   without one get `00:00:00:00:00:00` (e.g. loopback). On Linux, glibc
  //   reports a legacy IPv4 alias label (`eth0:1`) as the name of the address
  //   entry only; the link entry is named `eth0`, so aliases get a zero MAC.
  //   (Not verified on musl, Android or the BSDs.)
  // - Entries without an address or a netmask, or of another family, are
  //   skipped.
  let mac_of = |name: &str| -> [u8; 6] {
    all
      .iter()
      .filter(|ifa| ifa.interface_name == name)
      .find_map(|ifa| ifa.address.as_ref()?.as_link_addr()?.addr())
      .unwrap_or_default()
  };

  let mut out = Vec::new();
  for ifa in &all {
    let (Some(addr), Some(mask)) = (&ifa.address, &ifa.netmask) else {
      continue;
    };
    let (address, scope_id) = if let Some(a) = addr.as_sockaddr_in() {
      (IpAddr::V4(a.ip()), None)
    } else if let Some(a) = addr.as_sockaddr_in6() {
      (IpAddr::V6(a.ip()), Some(a.scope_id()))
    } else {
      continue;
    };
    let netmask = if let Some(m) = mask.as_sockaddr_in() {
      IpAddr::V4(m.ip())
    } else if let Some(m) = mask.as_sockaddr_in6() {
      IpAddr::V6(m.ip())
    } else {
      continue;
    };
    out.push(Interface {
      mac: mac_of(&ifa.interface_name),
      name: ifa.interface_name.clone(),
      address,
      scope_id,
      netmask,
    });
  }
  Ok(out)
}

// Caveats, same as the `netif` crate this replaces: only adapters whose
// operational status is up are listed, with one entry per unicast address.
// `name` is the adapter's friendly name (e.g. "Ethernet"), not its GUID, and
// the MAC is zero for adapters without a physical address.
#[cfg(windows)]
pub fn up() -> io::Result<Vec<Interface>> {
  use std::net::Ipv4Addr;
  use std::net::Ipv6Addr;
  use std::ptr::null;
  use std::ptr::null_mut;

  use windows_sys::Win32::NetworkManagement::IpHelper::GAA_FLAG_SKIP_ANYCAST;
  use windows_sys::Win32::NetworkManagement::IpHelper::GAA_FLAG_SKIP_DNS_SERVER;
  use windows_sys::Win32::NetworkManagement::IpHelper::GAA_FLAG_SKIP_MULTICAST;
  use windows_sys::Win32::NetworkManagement::IpHelper::GetAdaptersAddresses;
  use windows_sys::Win32::NetworkManagement::IpHelper::IP_ADAPTER_ADDRESSES_LH;
  use windows_sys::Win32::NetworkManagement::Ndis::IfOperStatusUp;
  use windows_sys::Win32::Networking::WinSock::AF_INET;
  use windows_sys::Win32::Networking::WinSock::AF_INET6;
  use windows_sys::Win32::Networking::WinSock::AF_UNSPEC;
  use windows_sys::Win32::Networking::WinSock::SOCKADDR;
  use windows_sys::Win32::Networking::WinSock::SOCKADDR_IN;
  use windows_sys::Win32::Networking::WinSock::SOCKADDR_IN6;

  const FLAGS: u32 =
    GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_DNS_SERVER | GAA_FLAG_SKIP_MULTICAST;

  // The adapter list can change between the two calls, so retry while the
  // buffer is too small (ERROR_BUFFER_OVERFLOW).
  const ERROR_BUFFER_OVERFLOW: u32 = 111;
  let mut len: u32 = 15 * 1024;
  let mut buf: Vec<u64>;
  let mut attempts = 0;
  loop {
    // u64 elements keep the buffer 8-byte aligned.
    buf = vec![0u64; (len as usize).div_ceil(8)];
    // SAFETY: `buf` is at least `len` bytes and suitably aligned.
    let result = unsafe {
      GetAdaptersAddresses(
        AF_UNSPEC as u32,
        FLAGS,
        null(),
        buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH,
        &mut len,
      )
    };
    match result {
      0 => break,
      ERROR_BUFFER_OVERFLOW if attempts < 5 => attempts += 1,
      // ERROR_NO_DATA
      232 => return Ok(Vec::new()),
      e => return Err(io::Error::from_raw_os_error(e as i32)),
    }
  }

  let ip = |sa: *const SOCKADDR| -> Option<(IpAddr, Option<u32>)> {
    if sa.is_null() {
      return None;
    }
    // SAFETY: the pointer comes from GetAdaptersAddresses and the cast
    // follows `sa_family`.
    unsafe {
      match (*sa).sa_family {
        AF_INET => {
          let a = &*(sa as *const SOCKADDR_IN);
          let raw = a.sin_addr.S_un.S_addr;
          Some((IpAddr::V4(Ipv4Addr::from(u32::from_be(raw))), None))
        }
        AF_INET6 => {
          let a = &*(sa as *const SOCKADDR_IN6);
          Some((
            IpAddr::V6(Ipv6Addr::from(a.sin6_addr.u.Byte)),
            Some(a.Anonymous.sin6_scope_id),
          ))
        }
        _ => None,
      }
    }
  };

  let mut out = Vec::new();
  let mut adapter = buf.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
  // SAFETY: the list is a linked list living inside `buf`.
  unsafe {
    while !adapter.is_null() {
      let a = &*adapter;
      adapter = a.Next;
      if a.OperStatus != IfOperStatusUp {
        continue;
      }
      let name = if a.FriendlyName.is_null() {
        String::new()
      } else {
        let mut n = 0;
        while *a.FriendlyName.add(n) != 0 {
          n += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(a.FriendlyName, n))
      };
      let [m0, m1, m2, m3, m4, m5, _, _] = a.PhysicalAddress;
      let mac = [m0, m1, m2, m3, m4, m5];

      let mut unicast = a.FirstUnicastAddress;
      while !unicast.is_null() {
        let u = &*unicast;
        unicast = u.Next;
        let Some((address, scope_id)) = ip(u.Address.lpSockaddr) else {
          continue;
        };
        let prefix = u32::from(u.OnLinkPrefixLength);
        let netmask = match address {
          IpAddr::V4(_) => {
            let ones = !0u32;
            IpAddr::V4(Ipv4Addr::from(
              ones & !ones.checked_shr(prefix).unwrap_or(0),
            ))
          }
          IpAddr::V6(_) => {
            let ones = !0u128;
            IpAddr::V6(Ipv6Addr::from(
              ones & !ones.checked_shr(prefix).unwrap_or(0),
            ))
          }
        };
        out.push(Interface {
          name: name.clone(),
          mac,
          address,
          scope_id,
          netmask,
        });
      }
    }
  }
  Ok(out)
}
