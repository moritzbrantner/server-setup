# server-setup

Turns a fresh Debian or Ubuntu machine into a secured Dokploy host. `ARCHITECTURE.md` is the authority for scope, the configuration contract and the module lifecycle.

## Boundaries

- This repository owns the host. Dokploy owns applications, domains, TLS, deployments and logs.
- `server_setup/` is the current implementation. The CLI, the wizard and the local UI use the same core and the same `/etc/server-setup/config.toml`; none of them changes the host in its own way.
- Every module follows `inspect`, `desired`, `plan`, `apply`, `validate`. Only `apply` changes the host.
- Unknown configuration keys are errors. Secrets stay out of the configuration file, and Dokploy versions are exact.
- `scripts/`, `server.conf` and the deployment engine are the earlier implementation, kept only for the migration (`LEGACY.md`). Do not extend them, and do not import them into `server_setup/`.
- Firewall, SSH hardening and Dokploy updates count as dangerous and need explicit confirmation. Keep the lockout checks.

## Checks

- `make lint` and `make test`. `make docker-sandbox-test` needs Docker.
- Never run `apply` or a script that changes the host on a development machine. `real-host-smoke.yml` is the real-host check.
- A new configuration key changes `server_setup/config.py`, `config.example.toml` and the tests together.
