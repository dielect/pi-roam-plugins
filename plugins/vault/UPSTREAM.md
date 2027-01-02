# Where this is from

[pi-roam-secrets-vault](https://github.com/VikashLoomba/pi-roam-secrets-vault) 0.3.0, commit `f0ee19a`, MIT, Copyright (c) 2026 Vikash Loomba (`LICENSE`). Copied, not followed: look at what is new there before Pi Roam is updated, and take over what matters.

Left out: text questions (`plugins/questions` and Pi Roam's own `ask` have them), and the secrets that only other plugins read (they use Pi Roam's `Secrets` themselves).

Changed:

- A secret is forgotten in memory only after it was deleted in the store. Before, one whose deletion failed looked deleted and was back after a restart.
- A session's deletion waits for its secrets, and is tried again. Before, a failure left them for good, and nobody was told. Values that no name has are removed.
- An update of the plugin no longer hangs the server. Before, the stand-ins with which Pi Roam tries new code were kept as the real store.
- Base64 is recognized in the middle of something longer, as in a `Basic` header, and base64url, too.
- Values that expired or were replaced are still hidden, as long as the session's worker runs.
- A value that Pi Roam's vault couldn't open is tried again each time. Before, only after a restart.
- What goes wrong while a session's secrets are read again is reported.
- A value of fewer than four characters is refused.
- The phone's `run` takes secrets, in `env` and `input`.
- The agent's tools are behind code mode and have switches, as those of the other plugins here.
