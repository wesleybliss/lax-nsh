# Lax: Zig (nanoui) vs Native Shell — light comparison

Ballpark numbers on one Linux desktop (Fedora, x86_64, GTK 4, `DISPLAY=:0`).
Not a lab-grade bench — enough to see the shape of the tradeoffs.

## What was compared

| | Zig Lax | NSH Lax (this repo) |
| --- | --- | --- |
| Stack | Zig 0.17 + vendored nanoui | Native Shell 0.6.1, **TSX** (QuickJS) |
| Workload (historical spike) | `ui-spike` with **2000** synthetic messages | Same shell UI + **2000** synthetic messages |
| Build | `zig build -Doptimize=ReleaseFast` | `nsh package --target linux` |
| Scope note | Full Slack client (`lax`, ~4.5 MB stripped) | Clone of Zig Lax — see README Status for remaining stubs |

NSH’s Linux package ships the **prebuilt full runner** (GTK + WebKit + media, etc.).
A Rust NSH app with a trimmed feature set would land smaller on disk.

## Binary size

| Artifact | Size |
| --- | ---: |
| Zig `lax` (ReleaseFast, **stripped**) | **~4.5 MB** |
| Zig `ui-spike` (stripped) | ~1.7 MB |
| NSH `Lax` executable | **~58 MB** |
| NSH `Lax.tar.gz` | ~24 MB |

**Takeaway:** Zig wins hard on disk. NSH TSX pays for a fat universal runner + QuickJS;
expect ~10×–15× the stripped Zig client unless you ship a Rust/trimmed NSH build.

## Memory (at rest, after ~2 s)

| | VmRSS | Private dirty | PSS |
| --- | ---: | ---: | ---: |
| Zig `ui-spike` (2k msgs) | ~141 MB | ~43 MB | ~83 MB |
| NSH Lax (2k msgs, historical spike) | ~155 MB | **~32 MB** | ~97 MB |

**Takeaway:** Similar RSS (shared GTK/GPU stacks dominate). NSH looked a bit leaner on
**private dirty**; Zig’s process held more uniquely-mapped memory for this spike.

## Feature parity note

This NSH tree targets **Zig Lax only** (`/home/wes/dev/lax-slack-clone`). Remaining gaps
are listed in the README Status section (Huddles stub, per-team settings files, NSH
write-size caps).
