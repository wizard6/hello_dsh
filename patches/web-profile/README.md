# Web-profile patch layer (user configuration)

Export of the local `$DSH_HOME/profiles/web` configuration that layers
customizations over the shipped `dsh web` profile. These files live in the
profile directory (`~/.dsh/profiles/web`), not in the harness checkout; the
harness tree itself stays untouched.

## Files

| File | What it does |
|---|---|
| `cordis.patch.yml` | The user-layer patch (applied after every bundle layer). Current contents: trim `dsh-web-ui` family to only the right-side panel + SSH, switch the workspace directory picker from the native OS chooser to the in-app browser backend (editable path + breadcrumbs + new folder), and statically mount the novel-workbench plugin. |
| `pnpm-workspace.yaml` | Profile pnpm workspace settings. `nodeLinker: hoisted`, `autoInstallPeers: false`, and `allowBuilds` granting build scripts for `cloudflared` / `cpu-features` / `ssh2` (needed by the dsh-web-ui family). |
| `package.json` | Profile manifest: dependencies (`@linxin666/dsh-web-ui-all`, `@dsh-desktop/desktop` local link, …) and `dsh.profile.bundles` (base + web-app + dsh-web-ui-all). |

## Apply

Copy the files into an existing `web` profile directory:

```text
~/.dsh/profiles/web/cordis.patch.yml
~/.dsh/profiles/web/pnpm-workspace.yaml
~/.dsh/profiles/web/package.json
```

then run `pnpm install` inside the profile (build scripts approved via
`allowBuilds`) and restart `dsh web` / the desktop shell.

> The `@dsh-desktop/desktop` dependency in `package.json` is a local
> `link:` to a sibling `my-dsh` checkout — adjust or drop it when applying
> elsewhere. `@dsh-external/dsh-novel-workbench` is mounted by the
> `cordis.patch.yml` `- insert:` row and must be present under
> `node_modules/@dsh-external/` (see the novel-workbench project README).
