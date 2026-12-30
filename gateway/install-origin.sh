#!/usr/bin/env bash
set -euo pipefail
umask 077
cd /opt/ligera-replica
[[ $EUID == 0 ]] || { echo 'Run with sudo'; exit 1; }
node_bin=$(command -v node)
case "$node_bin" in /usr/bin/node|/usr/local/bin/node) ;; *) echo 'Install system-wide Node 24'; exit 1;; esac
node -e 'if(+process.versions.node.split(".")[0]<22)process.exit(1)'
node --test test/ubuntu-origin.test.js
install -d -m 0700 /etc/ligera
if [[ ! -s /etc/ligera/replica.env ]]; then
  read -rsp 'Read-only ligera-media R2 access key ID: ' id; echo
  read -rsp 'Read-only R2 secret: ' secret; echo
  [[ $id =~ ^[a-zA-Z0-9]{16,128}$ && $secret =~ ^[a-zA-Z0-9]{32,128}$ ]] || exit 1
  printf 'R2_ACCOUNT_ID=e79e2c7e6da0c571ec9835fcc9bb5e69\nR2_BUCKET=ligera-media\nR2_ACCESS_KEY_ID=%s\nR2_SECRET_ACCESS_KEY=%s\n' "$id" "$secret" >/etc/ligera/replica.env
fi
if [[ ! -s /etc/ligera/origin.env ]]; then
  printf 'UBUNTU_MEDIA_KEY=%s\n' "$(openssl rand -hex 32)" >/etc/ligera/origin.env
fi
chmod 0600 /etc/ligera/{origin,replica}.env
for unit in ligera-origin.service ligera-replica.service ligera-replica.timer; do
  sed "s|/usr/bin/node|$node_bin|" "gateway/$unit" >"/etc/systemd/system/$unit"
  chmod 0644 "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemctl start ligera-replica.service
systemctl enable --now ligera-replica.timer ligera-origin.service
systemctl restart ligera-origin.service
systemctl is-active ligera-origin.service ligera-replica.timer
echo 'Next: connect the tunnel and Worker as documented in gateway/UBUNTU.md.'
