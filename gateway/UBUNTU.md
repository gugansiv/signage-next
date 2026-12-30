# Ubuntu-first media delivery

Studio uploads to a private Cloudflare R2 bucket. Ubuntu pulls media on an outbound HTTPS connection. The cloud player keeps using R2 when Ubuntu is offline. The next successful sync catches up. This service does not host Studio, replace the existing application on port 8080, back up PostgreSQL or automatically switch browsers to LAN playback.

## 1. Prepare Cloudflare

The Worker uses the STUDIO_MEDIA binding to the private ligera-media bucket in wrangler.jsonc. Keep R2_MEDIA_WRITE=1 enabled. No R2 access keys or CORS rules are needed for same-origin Worker delivery. Check r2BucketStatus for ready.

### Optional direct uploads above 100 MB

For direct S3 uploads set `R2_ACCOUNT_ID`, `R2_BUCKET` and `R2_MEDIA_WRITE=1`. Store `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` as Worker secrets from an R2 Object Read & Write credential scoped to that bucket. Keep the database binding and login secrets described in [Login](../docs/LOGIN.md). Deploy and check [health](https://studio.bonappetitcafe.co.uk/api/health) for database readiness and R2 configuration. Test an upload and preview in a test business.

Merge this rule into the bucket CORS policy for browser uploads and playback. Include other trusted player origins only if used.

```json
[{"AllowedOrigins":["https://studio.bonappetitcafe.co.uk"],"AllowedMethods":["GET","HEAD","PUT"],"AllowedHeaders":["Content-Type","If-None-Match","Range"],"ExposeHeaders":["ETag","Content-Range","Content-Length"]}]
```

### Ubuntu credential for either mode

Create a **separate Object Read Only** credential for the same bucket for Ubuntu. It can read every business in that bucket. Use a trusted machine with encrypted storage. Never share the directory over public HTTP.

## 2. Install on Ubuntu

Use systemd, Git and a system-wide Node.js 22.12+ or 24 at /usr/bin/node. Check the version before continuing. No npm packages are required by the replica. For a different system Node path update ExecStart. Use a new installation directory.

```bash
/usr/bin/node --version
df -h /var/lib
sudo git clone --depth 1 https://github.com/gugansiv/signage-next.git /opt/ligera-replica
cd /opt/ligera-replica
sudo install -d -m 0700 /etc/ligera
sudo touch /etc/ligera/replica.env
sudo chmod 0600 /etc/ligera/replica.env
sudoedit /etc/ligera/replica.env
```

Enter the following four values, replacing the placeholders. Use the account ID that owns the bucket. Do not copy any Studio passwords or database credentials.

```ini
R2_ACCOUNT_ID=replace_with_32_hex_digits
R2_BUCKET=ligera-media
R2_ACCESS_KEY_ID=replace_with_read_only_id
R2_SECRET_ACCESS_KEY=replace_with_read_only_secret
```

## 3. Test before scheduling

```bash
cd /opt/ligera-replica
sudo install -m 0644 gateway/ligera-replica.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start ligera-replica.service
sudo journalctl -u ligera-replica.service -n 25 --no-pager
sudo du -sh /var/lib/ligera-replica/
```

Look for copied, skipped and inventoryBytes. An inactive service after a successful run is normal. For HTTP 403 check account, bucket, credential scope and system clock. For a mismatch preserve the existing file separately and investigate before retrying. After success run

```bash
sudo systemctl enable --now ligera-replica.timer
systemctl list-timers ligera-replica.timer
```

Upload a test image, confirm it appears under /var/lib/ligera-replica/media/ after the next run and compare its sha256sum with the original. Each run starts five minutes after the previous one finishes. Monitor R2 operations and disk use. The inventory limit is 5,000,000,000 bytes and each file is limited to 250 MiB. Retained files can take local usage above 5 GB.

The copier checks type and length and logs the download SHA-256. It skips same-size existing files without hashing them again. Check integrity independently. Cloud deletion leaves Ubuntu copies intact. Apply your retention policy separately. To stop syncing without erasing media run `sudo systemctl disable --now ligera-replica.timer` and let any active copy finish. Revoke the Ubuntu credential when retiring the machine.

## 4. Prefer Ubuntu for playback

For this installation use a system-wide Node 24, Git, OpenSSL and a dedicated
read-only R2 credential for ligera-media. On a fresh Ubuntu host use these
commands instead of steps 2 and 3. This installer uses the café Cloudflare
account and leaves the existing port 8080 application alone.

```bash
sudo git clone --depth 1 https://github.com/gugansiv/signage-next.git /opt/ligera-replica
cd /opt/ligera-replica
sudo bash gateway/install-origin.sh
```

For an existing clean replica checkout run sudo git pull --ff-only on main
before running the same installer. Existing env files are reused. Use the
default replica directory. A failed sync leaves the Worker on R2.

1. Add a dedicated HTTPS hostname such as replica.bonappetitcafe.co.uk to the
   Ubuntu Cloudflare Tunnel, mapped to http://127.0.0.1:18083. Do not change
   the Studio route. Bypass caching for the replica hostname. A direct request
   without a valid signature should return 403. Do not expose the directory.
2. In signage-next production set UBUNTU_ORIGIN to that HTTPS origin without
   a trailing slash. Copy only the value of UBUNTU_MEDIA_KEY from
   /etc/ligera/origin.env into a Worker secret of the same name. Keep clocks
   synchronised. Never share the Studio signing secret with the server.
3. With the native R2 binding enabled, inspect a signed /api/media-file
   response on a test screen. X-Studio-Source should be ubuntu after sync.
   Stop only ligera-origin.service for one test request and verify r2.
   Restart it and retry after 30 seconds. Remove UBUNTU_ORIGIN to roll back.

Uploads go to R2 first. Immutable files replicate every five minutes.
Only authenticated native playback reads try Ubuntu. Direct S3 links skip
this path. A missing file, invalid response or failure before headers triggers
R2. The Worker waits up to 1.8 seconds for headers and backs off for 30 seconds
per isolate on network or server errors. Interrupted streams require a player
retry. This saves R2 reads but still uses Workers, Tunnel and Ubuntu uplink.
For loss of internet at the display keep the player's offline copy enabled.
