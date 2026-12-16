use super::*;

#[test]
fn nv12_to_rgb_uses_limited_range_and_uv_order() {
    let mut data = vec![128; PIXELS * 3 / 2];
    data[..3].copy_from_slice(&[16, 235, 81]);
    data[PIXELS + 2..PIXELS + 4].copy_from_slice(&[90, 240]);
    let mut rgb = vec![0; PIXELS * 3];
    convert(&data, 0, &mut rgb);
    assert_eq!(&rgb[..9], &[0, 0, 0, 255, 255, 255, 255, 0, 0]);
}

#[test]
fn rotation_uses_center_crop_and_reverses_opposite_views() {
    let mut data = vec![128; PIXELS * 3 / 2];
    data[0] = 16;
    data[(H - 1) * W + 437] = 235;
    let mut rgb = vec![0; PIXELS * 3];
    for turns in 0..4 {
        convert(&data, turns, &mut rgb);
        let offset = if turns < 2 { 0 } else { rgb.len() - 3 };
        let value = if turns % 2 == 0 { 0 } else { 255 };
        assert_eq!(&rgb[offset..offset + 3], &[value; 3]);
    }
}
