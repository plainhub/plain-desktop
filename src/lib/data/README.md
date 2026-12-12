# emoji-shortcodes-iamcal.json

Derived from `emojibase-data@17.0.0` (`en/shortcodes/iamcal.json`), the only
dataset this project uses. Shortcode data originally comes from
[iamcal/emoji-data](https://github.com/iamcal/emoji_data), aggregated by
[emojibase](https://github.com/milesj/emojibase) — both MIT licensed. See
`emoji-shortcodes-iamcal.LICENSE`.

Each lowercase shortcode maps directly to its emoji string. To refresh the
data, decode each hyphen-separated hex key with `String.fromCodePoint`.
Append U+FE0F for single code points with the Emoji property but without
Emoji_Presentation. Expand aliases into separate keys and keep the first
mapping for each shortcode.
