# Girih

Vite + Konva canvas app. Deployed as a static site at `girih.static.guvv.cc`.

## Dev environment

Uses `nix develop` via direnv. Enter the shell by cd-ing into the repo (direnv activates automatically), or use `direnv exec` from elsewhere.

## Build & Deploy

```bash
cd /home/stefan/repos/girih && direnv exec . npm run deploy
```

This builds with vite and copies `dist/` to `$DEPLOY_DIR` (set to `/var/static/girih` in `.envrc.local`), which is served at `https://girih.static.guvv.cc`.
