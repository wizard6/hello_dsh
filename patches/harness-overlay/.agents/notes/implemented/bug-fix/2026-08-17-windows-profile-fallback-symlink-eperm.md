# Agent Note: Tolerate Windows profile-fallback junction races as EPERM

Status: implemented

English | [中文](2026-08-17-windows-profile-fallback-symlink-eperm.zh.md)

## Problem

`healProfilesModuleFallback` maintains `$DSH_HOME/profiles/node_modules` with one junction per package. Concurrent `dsh` hosts (desktop shell plus `dsh web`, or two desktop launches) heal the same fallback together. On Windows, `ensureSymlink` compared `readlinkSync` to the desired target with raw string equality, so slash-form or casing differences treated a correct junction as stale, deleted it, and recreated it on every boot. That widened the write window; the losing writer often saw `EPERM` (not only `EEXIST`) from `symlinkSync`, and the desktop shell surfaced `dsh exited before printing its URL` with the junction errno. The earlier [unlink note](2026-08-12-unlink-stale-profile-fallback-links.md) fixed junction *removal*; it did not cover path-normalized identity or EPERM as a lost-race signal.

## Decision

`ensureSymlink` resolves the desired target to an absolute path before create/compare, treats `resolve(existing) === resolve(desired)` as an already-correct link, retries on `EEXIST` / `EPERM` / `EACCES` / `EBUSY`, and on Windows falls back to `cmd /c mklink /J` when Node's junction API still fails. `healProfilesModuleFallback` soft-skips a single Windows link-race error after those retries so one contended reparse point cannot abort host boot; a foreign real directory still fails loud. The desktop shell must boot a discoverable deepseek-harness checkout (`DSH_DESKTOP_REPO`, packaged `config/launch.json`, or a sibling tree) and must not fall through to a global `dsh` on PATH that may predate these fixes.

## Alternatives considered

**Require Windows Developer Mode / elevated symlinks.** Junctions already avoid privilege for directory links; the failure mode was a race, not missing SeCreateSymbolicLinkPrivilege.

**Serialize heals with a lock file under `$DSH_HOME`.** Correct but adds cross-process locking to every cold start; normalizing identity, mklink fallback, and soft-skip remove the need for the common case.

**Skip healing when the link already exists as any junction.** Would leave moved installations pointing at vanished checkouts.

## Consequences

Desktop and CLI cold starts no longer fail intermittently when another host is healing the same fallback. Path-form differences no longer force unlink+recreate on every boot. Packaged desktop double-clicks still use the local checkout when `launch.json` or a sibling `deepseek-harness` tree is present. Required verification: `packages/boot/app-boot` profile unit tests, including a separator-normalized idempotent heal case on Windows; desktop launch without `DSH_DESKTOP_REPO` still resolves the sibling or `launch.json` checkout.
