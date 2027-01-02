# Project archive

The January 2, 2027 redesign is complete. This directory preserves historical material without adding it to the running application.

- `legacy-site/`: original standalone HTML site, preserved as reference.
- `legacy-app/`: Vue components, views, data, and visual assets outside the current production dependency graph. The worker used by Afterimage remains active in `app/src/workers/`.
- `legacy-tools/`: earlier migration/parity, diagnostics, and verification scripts. They describe historical application behavior and are not the verification suite for the current release.
- `design/`: older UI sketches, font previews, brand motion experiments, and the archived display-oriented README with its graphics.
- `legacy-config/`: retired repository configuration.
- `manuscript/` and `r2-orphans/`: previously archived creative/source material.
- `local/` (Git-ignored): original agent/harness settings, old generated builds, screenshots, references, and portrait experiments. The exact reversible move map is stored there.

Current production assets live in `app/public/` and retain their original URL paths. The local audio library lives in `app/local/music/`, is loopback-only in development, and remains excluded from deployment.

For historical reproduction, use the appropriate earlier Git revision; archived source files retain their original contents but are no longer part of the active import graph.

Publication note: `legacy-site/`, `manuscript/`, `r2-orphans/`, and `local/` are retained in the local checkout only. The public repository does not duplicate private source archives or unused media.
