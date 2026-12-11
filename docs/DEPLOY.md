# Deploy CrusherDesk to Mumbai

Use an **8 GiB x86-64 Lightsail VPS** in `ap-south-1` with Ubuntu 24.04 LTS, a static IPv4 address, and an encrypted block disk for files. The five long-running containers reserve up to 5.125 GiB. The host, Coolify, backup tools and filesystem cache share the remaining 2.875 GiB. The migration service can use an additional 256 MiB during deployment. In Coolify, use one worker replica and avoid running multiple image builds and backups concurrently on this host.

| Service | Container limit | Public access |
|---|---:|---|
| PostgreSQL 16 with pgBackRest | 2,560 MiB | Private |
| Valkey 8 | 256 MiB | Private |
| Fastify API | 768 MiB | Through web at `/v1` |
| BullMQ worker and Chromium | 1,536 MiB | Private |
| Caddy web | 128 MiB | Through the Coolify proxy |

The repo carries the §22 security requirements in [logging-security.md](spec/logging-security.md). The memory allocations above use the launch specification.

## 1. Provision Lightsail and restrict the public firewall

Run from your AWS CLI workstation. Use a Lightsail SSH public key already registered in Mumbai. The CLI queries the current instance bundles for an 8 GiB Linux IPv4 plan. If your instance and static IP already exist, set the same variables and go straight to the firewall commands.

```bash
export AWS_REGION=ap-south-1
export INSTANCE=crusherdesk-prod
export STATIC_IP_NAME=crusherdesk-prod-ip
read -rp 'Lightsail SSH key name in Mumbai: ' LIGHTSAIL_KEY
read -rp 'Your admin IPv4 CIDR, including /32 for a single address: ' ADMIN_CIDR
BUNDLE=$(aws lightsail get-bundles --region "$AWS_REGION" \
  --query "sort_by(bundles[?isActive && ramSizeInGb == \`8\` && publicIpv4AddressCount > \`0\` && contains(supportedPlatforms, 'LINUX_UNIX')], &price)[0].bundleId" \
  --output text)
test -n "$BUNDLE" && test "$BUNDLE" != None
aws lightsail create-instances --region "$AWS_REGION" --instance-names "$INSTANCE" \
  --availability-zone ap-south-1a --blueprint-id ubuntu_24_04 --bundle-id "$BUNDLE" \
  --key-pair-name "$LIGHTSAIL_KEY" --ip-address-type dualstack
until test "$(aws lightsail get-instance --region "$AWS_REGION" --instance-name "$INSTANCE" \
  --query instance.state.name --output text)" = running; do sleep 5; done
aws lightsail allocate-static-ip --region "$AWS_REGION" --static-ip-name "$STATIC_IP_NAME"
aws lightsail attach-static-ip --region "$AWS_REGION" --static-ip-name "$STATIC_IP_NAME" \
  --instance-name "$INSTANCE"
ORIGIN_IP=$(aws lightsail get-static-ip --region "$AWS_REGION" --static-ip-name "$STATIC_IP_NAME" \
  --query staticIp.ipAddress --output text)
```

Keep an SSH session open before replacing rules on an existing instance. The following replaces the complete public firewall for the selected instance. Fetch both official Cloudflare ranges and validate that neither list is empty before submitting it. Repeat this block when Cloudflare changes its ranges.

```bash
set -euo pipefail
CF_V4=$(curl -fsS --retry 3 https://www.cloudflare.com/ips-v4)
CF_V6=$(curl -fsS --retry 3 https://www.cloudflare.com/ips-v6)
RULES=$(mktemp)
python3 - "$ADMIN_CIDR" "$CF_V4" "$CF_V6" > "$RULES" <<'PY'
import ipaddress, json, sys
admin = ipaddress.IPv4Network(sys.argv[1])
v4 = [str(ipaddress.IPv4Network(net)) for net in sys.argv[2].split()]
v6 = [str(ipaddress.IPv6Network(net)) for net in sys.argv[3].split()]
if not v4 or not v6:
    raise SystemExit("Cloudflare range list is empty")
web = {"protocol": "tcp", "cidrs": v4, "ipv6Cidrs": v6}
ssh = {"fromPort": 22, "toPort": 22, "protocol": "tcp", "cidrs": [str(admin)]}
json.dump([ssh, {"fromPort": 80, "toPort": 80, **web},
           {"fromPort": 443, "toPort": 443, **web}], sys.stdout)
PY
aws lightsail put-instance-public-ports --region ap-south-1 \
  --instance-name "$INSTANCE" --port-infos "file://$RULES"
rm -- "$RULES"
aws lightsail get-instance-port-states --region ap-south-1 --instance-name "$INSTANCE"
ssh "ubuntu@$ORIGIN_IP"
```

Use the static IPv4 address for SSH from the admin CIDR. Leave 8000, 5432, 6379, and application ports out of the public firewall. Lightsail applies these firewall rules to public traffic. Docker does not publish database or queue ports. [Lightsail firewalls](https://docs.aws.amazon.com/lightsail/latest/userguide/understanding-firewall-and-port-mappings-in-amazon-lightsail.html) · [Cloudflare IP ranges](https://www.cloudflare.com/ips/)

## 2. Mount the encrypted file disk and install Coolify

From the AWS CLI workstation, attach a new disk in the instance's availability zone. Adjust 100 GiB to your expected photo and export footprint.

```bash
aws lightsail create-disk --region ap-south-1 --disk-name crusherdesk-prod-files \
  --availability-zone ap-south-1a --size-in-gb 100
until test "$(aws lightsail get-disk --region ap-south-1 --disk-name crusherdesk-prod-files \
  --query disk.state --output text)" = available; do sleep 5; done
aws lightsail attach-disk --region ap-south-1 --disk-name crusherdesk-prod-files \
  --instance-name "$INSTANCE" --disk-path /dev/xvdf
```

On the VPS identify the new disk by size and path. Run the formatting block once on the new empty disk. Restore an existing disk by mounting its filesystem UUID and skipping the formatting block.

```bash
set -euo pipefail
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS,SERIAL
read -rp 'Path of the new empty files disk: ' FILES_DISK
test -b "$FILES_DISK"
test "$(lsblk -dn -o TYPE "$FILES_DISK")" = disk
test "$(lsblk -ln -o NAME "$FILES_DISK" | wc -l)" -eq 1
test -z "$(lsblk -dn -o MOUNTPOINTS "$FILES_DISK")"
test -z "$(sudo wipefs --noheadings "$FILES_DISK")"
if grep -Eq '[[:space:]]/srv/files/prod[[:space:]]' /etc/fstab; then
  echo "The production files mount already has an fstab entry" >&2
  exit 1
fi
sudo mkfs.ext4 -L crusherdesk-files "$FILES_DISK"
sudo install -d -m 0750 /srv/files/prod
FILES_UUID=$(sudo blkid -s UUID -o value "$FILES_DISK")
test -n "$FILES_UUID"
printf 'UUID=%s /srv/files/prod ext4 defaults,nodev,nosuid 0 2\n' "$FILES_UUID" | sudo tee -a /etc/fstab
sudo mount /srv/files/prod
mountpoint -q /srv/files/prod
sudo chown 1000:1000 /srv/files/prod
sudo chmod 0750 /srv/files/prod
```

Keep Docker from starting the app before the data disk mounts. Enable key-only SSH after confirming a second key-based session works. Install Coolify on this VPS and keep its dashboard private.

```bash
sudo install -d /etc/systemd/system/docker.service.d
printf '[Unit]\nRequiresMountsFor=/srv/files/prod\n' | \
  sudo tee /etc/systemd/system/docker.service.d/crusherdesk-files.conf
sudo systemctl daemon-reload
sudo apt-get update
sudo apt-get install -y ca-certificates curl fail2ban python3-systemd restic
sudo systemctl enable --now fail2ban
printf '[sshd]\nenabled = true\nbackend = systemd\n' | sudo tee /etc/fail2ban/jail.d/sshd.local
sudo systemctl reload fail2ban
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' | \
  sudo tee /etc/ssh/sshd_config.d/10-crusherdesk.conf
sudo sshd -t && sudo systemctl reload ssh
INSTALLER=$(mktemp)
curl -fsSL https://cdn.coollabs.io/coolify/install.sh -o "$INSTALLER"
sudo bash "$INSTALLER"
rm -- "$INSTALLER"
```

From the workstation, open the dashboard through SSH at `http://127.0.0.1:8000` and create the admin account. [Coolify installation](https://coolify.io/docs/get-started/installation)

```bash
ssh -N -L 8000:127.0.0.1:8000 "ubuntu@$ORIGIN_IP"
```

## 3. Prepare production secrets and S3

Create a private bucket in `ap-south-1` using your provisioning identity. Use a globally unique name without dots for S3 virtual-host TLS. Give the VPS backup key list and location access for this bucket and get, put, and delete access to the two backup prefixes. For multipart backups include abort and list-parts permissions under those prefixes. Use separate repository passwords for pgBackRest and restic and store copies in the recovery vault.

```bash
read -rp 'New Mumbai backup bucket name: ' S3_BUCKET
aws s3api create-bucket --region ap-south-1 --bucket "$S3_BUCKET" \
  --create-bucket-configuration LocationConstraint=ap-south-1
aws s3api put-public-access-block --region ap-south-1 --bucket "$S3_BUCKET" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-encryption --region ap-south-1 --bucket "$S3_BUCKET" \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
```

In Coolify enter the variables from [the production template](../deploy/.env.production.example). Generate separate 32-byte hex values for the Postgres owner, app and diagnostic roles, Valkey and Better Auth with `openssl rand -hex 32`. Put matching passwords into the connection URLs. Use `PUBLIC_API_URL=https://app.crusherdesk.com`. The web and mobile clients use that same origin; there is no separate `api.` host. Leave `CORS_ORIGINS` empty for same-origin web. Set the worker's `AI_GATEWAY_API_KEY` and choose an available vision model. The Sentry DSN in the template is reserved for a scrubbed integration.

Create the pgBackRest config on the VPS before deploying the stack. The bind-mounted config contains the backup key and is readable by the Postgres container user. Keep the values below in a root-owned file managed by your secret store. Enter values as literal shell assignments in the editor and keep passwords hexadecimal.

```bash
sudo install -d -m 0700 /etc/crusherdesk
sudo install -m 0600 /dev/null /etc/crusherdesk/backups.env
sudoedit /etc/crusherdesk/backups.env
```

```dotenv
AWS_DEFAULT_REGION=ap-south-1
AWS_ACCESS_KEY_ID=REPLACE_WITH_BACKUP_KEY
AWS_SECRET_ACCESS_KEY=REPLACE_WITH_BACKUP_SECRET
S3_BUCKET=REPLACE_WITH_BUCKET_NAME
PGBACKREST_CIPHER_PASS=REPLACE_WITH_PGBACKREST_PASSWORD
RESTIC_PASSWORD=REPLACE_WITH_RESTIC_PASSWORD
RESTIC_REPOSITORY=s3:https://s3.ap-south-1.amazonaws.com/REPLACE_WITH_BUCKET_NAME/restic/production
CD_COMPOSE_PROJECT=REPLACE_WITH_COOLIFY_COMPOSE_PROJECT
```

```bash
sudo bash -eu <<'SH'
. /etc/crusherdesk/backups.env
uid=$(docker run --rm --entrypoint id postgres:16-bookworm -u postgres)
gid=$(docker run --rm --entrypoint id postgres:16-bookworm -g postgres)
install -o "$uid" -g "$gid" -m 0600 /dev/null /etc/crusherdesk/pgbackrest.conf
cat > /etc/crusherdesk/pgbackrest.conf <<EOF
[global]
repo1-type=s3
repo1-path=/pgbackrest/production
repo1-s3-endpoint=s3.ap-south-1.amazonaws.com
repo1-s3-region=ap-south-1
repo1-s3-bucket=$S3_BUCKET
repo1-s3-key=$AWS_ACCESS_KEY_ID
repo1-s3-key-secret=$AWS_SECRET_ACCESS_KEY
repo1-cipher-type=aes-256-cbc
repo1-cipher-pass=$PGBACKREST_CIPHER_PASS
repo1-retention-full-type=time
repo1-retention-full=30
process-max=2
start-fast=y
log-level-file=off

[crusherdesk]
pg1-path=/var/lib/postgresql/data
EOF
SH
```

## 4. Deploy the Compose application and verify HTTPS

1. In Cloudflare create a **Proxied** A record for `app` and one for `admin`, both pointing to the Lightsail static IP. Choose **Full (strict)** TLS and enable HTTPS redirects. Create one Origin CA certificate for `crusherdesk.com` and `*.crusherdesk.com`.
2. On the VPS install the certificate and key into Coolify's default Traefik proxy directory. The paths supplied to `install` are the files from the Cloudflare dashboard.

   ```bash
   sudo install -d -m 0700 /data/coolify/proxy/certs
   sudo install -m 0600 ./cloudflare-origin.pem /data/coolify/proxy/certs/crusherdesk.pem
   sudo install -m 0600 ./cloudflare-origin.key /data/coolify/proxy/certs/crusherdesk.key
   ```

3. In Coolify go to **Server → Proxy → Dynamic Configuration**, add `crusherdesk-tls.yaml`, and save.

   ```yaml
   tls:
     certificates:
       - certFile: /traefik/certs/crusherdesk.pem
         keyFile: /traefik/certs/crusherdesk.key
   ```

4. Add a **Docker Compose from Git** app for the CrusherDesk repository on `main`. Set **Base Directory** to `/deploy` and **Docker Compose Location** to `/docker-compose.prod.yml`. Set the domain for `web` to `https://app.crusherdesk.com:8080` and for `admin` to `https://admin.crusherdesk.com:8081`. The ports select the internal Caddy listeners. Users connect on 443. Keep the shared predefined-network option off. Save the settings and deploy.
5. Inspect the one-shot `migrate` service logs for `migrations applied` and `login enabled: app_user, diag_writer`. API and worker startup wait for this container to succeed. Verify HTTPS from the workstation.

```bash
read -rp 'CrusherDesk HTTPS origin: ' PUBLIC_API_URL
curl -fsS "$PUBLIC_API_URL/healthz"
curl -fsS "$PUBLIC_API_URL/readyz"
curl -fsSI "$PUBLIC_API_URL/trips"
curl -sS -o /dev/null -w '%{http_code}\n' "$PUBLIC_API_URL/v1/me"  # Expected 401 before login
```

The migration service uses the database owner credentials. For a standalone Compose installation, run the same commands in that installation's checkout with its env file. Coolify runs them on deployment.

```bash
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml \
  run --rm migrate sh -ec 'pnpm db:migrate && pnpm db:roles'
```

Monitor `/healthz` and `/readyz`. Configure alerts at 80% disk, CPU, and memory, two hours since the last WAL archive, and 26 hours since the last full backup. Retain scrubbed logs for 14 days in the log sink. Keep Cloudflare caching disabled for `/v1/*`. [Coolify Compose](https://coolify.io/docs/applications/builds/docker-compose) · [Coolify custom TLS](https://coolify.io/docs/core/networking/proxy/traefik/custom-ssl-certs)

For a fresh database, open the API service terminal in Coolify. Substitute the first customer's details and initialize their owner login. Hand the temporary password to the owner through your existing secret-sharing channel.

```sh
printf 'Initial owner password: '
stty -echo
IFS= read -r OWNER_INITIAL_PASSWORD
stty echo
printf '\n'
export OWNER_INITIAL_PASSWORD
node apps/api/src/scripts/create-account.ts --account-name 'Crusher company' \
  --plan single_plant --status active --owner-name 'Plant owner' \
  --owner-phone +919800000000 --plant-name 'Main plant' --plant-code A1 --language mr
unset OWNER_INITIAL_PASSWORD
```

### Outgrid console (admin.crusherdesk.com)

The `admin` Compose service (`apps/admin/Dockerfile`, `deploy/admin/Caddyfile`, port 8081) serves the
console and proxies only `/v1/super-admin/*` to the API; the tenant web host refuses that path. Publish
`admin.crusherdesk.com` only behind Cloudflare Access (Outgrid email allow-list + MFA). Create the first
super admin once, from the API container, and scan the printed `otpauth://` URI into an authenticator:

```sh
read -rs SUPER_ADMIN_INITIAL_PASSWORD && export SUPER_ADMIN_INITIAL_PASSWORD
node apps/api/src/admin/seed-super-admin.ts --email ops@outgrid.in --name "Outgrid Ops"
unset SUPER_ADMIN_INITIAL_PASSWORD
```

## 5. Start continuous WAL archiving and nightly backups

Find the Coolify project for the production Postgres container and set `CD_COMPOSE_PROJECT` in `/etc/crusherdesk/backups.env`. Confirm the selected container is production if this host also runs staging. Initialize the two new repositories once.

```bash
sudo docker ps --filter label=com.docker.compose.service=postgres \
  --format 'table {{.ID}}\t{{.Names}}\t{{.Label "com.docker.compose.project"}}'
sudoedit /etc/crusherdesk/backups.env
sudo bash -eu <<'SH'
set -a
. /etc/crusherdesk/backups.env
set +a
PG=$(docker ps --filter "label=com.docker.compose.project=$CD_COMPOSE_PROJECT" \
  --filter label=com.docker.compose.service=postgres --format '{{.ID}}')
test -n "$PG"
docker exec -u postgres "$PG" pgbackrest --stanza=crusherdesk stanza-create
docker exec -u postgres "$PG" pgbackrest --stanza=crusherdesk check
restic init
SH
```

Postgres calls pgBackRest for every completed WAL segment and switches segments at least every five minutes when it has changes. Install the nightly script from the deployed commit and run the first backup before allowing site traffic.

```bash
sudo install -m 0750 deploy/backup.sh /usr/local/sbin/crusherdesk-backup
sudo tee /etc/systemd/system/crusherdesk-backup.service >/dev/null <<'UNIT'
[Unit]
Description=CrusherDesk PostgreSQL and files backup
Requires=docker.service
After=docker.service
RequiresMountsFor=/srv/files/prod

[Service]
Type=oneshot
UMask=0077
EnvironmentFile=/etc/crusherdesk/backups.env
ExecStart=/usr/local/sbin/crusherdesk-backup
UNIT
sudo tee /etc/systemd/system/crusherdesk-backup.timer >/dev/null <<'UNIT'
[Unit]
Description=Run CrusherDesk backups at 03:30 IST

[Timer]
OnCalendar=*-*-* 03:30:00 Asia/Kolkata
Persistent=true

[Install]
WantedBy=timers.target
UNIT
sudo systemctl daemon-reload
sudo systemctl start crusherdesk-backup.service
sudo systemctl enable --now crusherdesk-backup.timer
sudo systemctl list-timers crusherdesk-backup.timer
sudo journalctl -u crusherdesk-backup.service -n 30
```

Schedule a weekly VPS snapshot from your AWS management scheduler and retain it according to your 30-day policy. The S3 repositories are the primary database and file restore sources. The snapshot covers the host.

```bash
aws lightsail create-instance-snapshot --region ap-south-1 --instance-name crusherdesk-prod \
  --instance-snapshot-name "crusherdesk-prod-$(date -u +%F)"
```

## 6. Prove one scratch restore

Run before launch and monthly afterward. Use a scratch VPS or a separate filesystem with enough space for the full database and file set. This drill uses a local-only database socket and a new scratch directory. Both the restore command and WAL recovery need S3 access.

```bash
sudo bash -eu <<'SH'
set -a
. /etc/crusherdesk/backups.env
set +a
PG=$(docker ps --filter "label=com.docker.compose.project=$CD_COMPOSE_PROJECT" \
  --filter label=com.docker.compose.service=postgres --format '{{.ID}}')
test -n "$PG"
IMAGE=$(docker inspect -f '{{.Image}}' "$PG")
SCRATCH=$(mktemp -d /var/tmp/crusherdesk-restore.XXXXXX)
RESTORE_CONTAINER="crusherdesk-restore-$(date +%s)"
trap 'docker rm -f "$RESTORE_CONTAINER" >/dev/null 2>&1 || true' EXIT
install -m 0700 -o "$(docker exec "$PG" id -u postgres)" \
  -g "$(docker exec "$PG" id -g postgres)" -d "$SCRATCH/postgres"
CONFIG=/etc/crusherdesk/pgbackrest.conf:/etc/pgbackrest/pgbackrest.conf:ro
docker run --rm --user postgres -v "$CONFIG" -v "$SCRATCH/postgres:/restore" \
  --entrypoint pgbackrest "$IMAGE" --stanza=crusherdesk --pg1-path=/restore \
  --type=immediate --target-action=promote --archive-mode=off restore
docker run -d --name "$RESTORE_CONTAINER" --user postgres \
  -v "$CONFIG" -v "$SCRATCH/postgres:/restore" --entrypoint postgres "$IMAGE" \
  -D /restore -c "listen_addresses=" -c "unix_socket_directories=/tmp" -c archive_mode=off
for _ in $(seq 1 60); do
  state=$(docker exec "$RESTORE_CONTAINER" psql -h /tmp -U postgres -d crusherdesk \
    -Atc 'select pg_is_in_recovery()' 2>/dev/null || true)
  [ "$state" = f ] && break
  sleep 2
done
test "$state" = f
docker exec "$RESTORE_CONTAINER" psql -h /tmp -U postgres -d crusherdesk -v ON_ERROR_STOP=1 \
  -c 'select count(*) as accounts from accounts' -c 'select count(*) as attachments from attachments' \
  -c 'select count(*) as retained_diagnostics from diag_logs'
restic check
restic restore latest --target "$SCRATCH/files"
test -d "$SCRATCH/files/srv/files/prod"
printf 'Restore verified under %s\n' "$SCRATCH"
SH
```

Compare the restored account and attachment counts with the chosen backup, open a known restored file, and record elapsed time against the four-hour recovery target. The unlogged diagnostics should be empty. The worker recreates missing daily partitions at startup. [pgBackRest user guide](https://pgbackrest.org/user-guide.html) · [restic restoring](https://restic.readthedocs.io/en/stable/050_restore.html)

## 7. Build the staging and production Android APKs

Run from the mobile directory in the checked-out monorepo. Link your Expo project, then commit the resulting `extra.eas.projectId` before building from a clean checkout. Use a separate staging API, database, hostname, file storage, and secrets for staging.

```bash
cd apps/mobile
eas() { pnpm dlx eas-cli@latest "$@"; }
eas login
eas project:init
eas env:create --environment preview --name EXPO_PUBLIC_API_URL \
  --value https://staging.crusherdesk.com --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_API_URL \
  --value https://app.crusherdesk.com --visibility plaintext
eas build --platform android --profile staging
eas build --platform android --profile production
```

Both profiles use the repository's Node and pnpm versions and the SDK 54 Android builder. The build requires an HTTPS API origin. Both APKs share an Android package identity, so install staging on a test handset. Keep the signing key and Expo project access in the release vault. Sign in, sync a trip, and confirm a Marathi slip on the physical Bluetooth printer before handing out the production APK. [EAS monorepos](https://docs.expo.dev/build-reference/build-with-monorepos/) · [EAS profile options](https://docs.expo.dev/eas/json/)
