# gnome-fxrate

A GNOME Shell 51 extension that shows currency exchange rates in the top bar,
one item per currency pair (for example `EUR R$ 6.21`). Rates come from
Coinbase, AwesomeAPI or Yahoo Finance. When there is no current rate, the value
shows as `--` (for example `EUR $ --`).

## Install

```sh
gnome-extensions pack --force --extra-source=lib
gnome-extensions install --force fxrate@mscansian.github.io.shell-extension.zip
```

On Wayland the running shell does not load newly installed extensions. Log out
and back in, then enable it:

```sh
gnome-extensions enable fxrate@mscansian.github.io
```

To try it without logging out, run a nested shell:
`dbus-run-session gnome-shell --devkit --wayland`.

## Test

From the repository root:

```sh
gjs -m tests/run.js
glib-compile-schemas --strict --dry-run schemas/
```
