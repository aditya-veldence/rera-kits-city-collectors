# Handoff: RERA city collectors → `Veldence/veldence-web`

This repository is a **read-only member handoff** for `rera-kits/` until `aditya-veldence` has **Write** on the org repo.

## Branch

| Branch | Contents |
|--------|----------|
| `feat/rera-kits-city-collectors` | Full `rera-kits/` tree (192 files): Bengaluru, Maharashtra, Hyderabad, Delhi NCR, `watch/` |

## For Ankit / anyone with Write on `veldence-web`

```bash
git clone https://github.com/Veldence/veldence-web.git
cd veldence-web
git remote add aditya-handoff https://github.com/aditya-veldence/rera-kits-city-collectors.git
git fetch aditya-handoff feat/rera-kits-city-collectors
git checkout -b feat/rera-kits-city-collectors FETCH_HEAD
# Or merge onto main:
git checkout main && git pull
git merge --no-ff aditya-handoff/feat/rera-kits-city-collectors -m "Add RERA city collector kits (rera-kits)"
git push origin feat/rera-kits-city-collectors
# Open PR on GitHub or merge to main
```

## Local source (Aditya)

- Machine branch: `feat/rera-kits-city-collectors` @ `4afbc14b` in `veldence-website-related`
- Org `git push` fails with **403** (member has **Read** only; forking disabled)

## Kits overview

See `rera-kits/README.md`.