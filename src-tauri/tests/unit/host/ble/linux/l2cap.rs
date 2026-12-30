use super::*;

#[test]
fn linux_bluetooth_address_uses_bluez_abi() {
    let address = address_for("AA:12:34:56:78:BB", true, 0x0080).unwrap();
    assert_eq!(size_of::<SockAddrL2>(), 14);
    assert_eq!(std::mem::offset_of!(SockAddrL2, address_type), 12);
    assert_eq!(address.psm.to_ne_bytes(), [0x80, 0x00]);
    assert_eq!(address.address, [0xbb, 0x78, 0x56, 0x34, 0x12, 0xaa]);
    assert_eq!(format_address(&address.address), "AA:12:34:56:78:BB");
    assert_eq!(address.address_type, BDADDR_LE_RANDOM);
}

#[tokio::test]
async fn packet_boundaries_survive_mtu_splitting_and_truncation() {
    let (local, remote) = rustix::net::socketpair(
        AddressFamily::UNIX,
        SocketType::SEQPACKET,
        SocketFlags::NONBLOCK | SocketFlags::CLOEXEC,
        None,
    )
    .unwrap();
    let socket = Socket {
        fd: register(local).unwrap(),
        mtu: 3,
    };
    let peer = Socket::new(register(remote).unwrap());
    socket.write_all(b"abcdefg").await.unwrap();
    let mut buf = [0; 3];
    assert_eq!(peer.read(&mut buf).await.unwrap(), 3);
    assert_eq!(&buf, b"abc");
    assert!(peer.read(&mut buf[..2]).await.is_err());
    assert_eq!(peer.read(&mut buf).await.unwrap(), 1);
    assert_eq!(buf[0], b'g');
    drop(peer);
    assert!(socket.write_all(b"x").await.is_err());
}
