import QRCode from 'qrcode';

// Never use the current URL: it may contain a pairing code, display key or preview host.
export const apkURL = 'https://studio.bonappetitcafe.co.uk/downloads/ligera-player.apk';

export function mountAndroidDownload(host) {
  const box = document.createElement('section');
  box.className = 'apk-install';
  box.setAttribute('aria-label', 'Ligera Player for Android');
  box.innerHTML = `
    <div class="apk-links">
      <a class="apk-file" href="${apkURL}" download="ligera-player.apk" rel="noreferrer">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>
        Download Android APK · v1.5
      </a>
      <button type="button" aria-expanded="false">Show download QR</button>
      <a class="apk-checksum" href="${apkURL}.sha256" download="ligera-player.apk.sha256" rel="noreferrer" aria-label="Download SHA-256 checksum">SHA-256</a>
    </div>
    <div class="apk-scan" hidden>
      <canvas aria-label="QR code to download Ligera Player for Android"></canvas>
      <span>Scan to download Ligera Player. To pair a display, use the separate pairing code.</span>
    </div>`;
  const toggle = box.querySelector('button');
  const panel = box.querySelector('.apk-scan');
  const canvas = panel.querySelector('canvas');
  let drawn = false;
  toggle.addEventListener('click', async () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    toggle.textContent = panel.hidden ? 'Show download QR' : 'Hide download QR';
    if (panel.hidden) return;
    if (!drawn) {
      drawn = true;
      try {
        await QRCode.toCanvas(canvas, apkURL, { scale: 7, margin: 4, errorCorrectionLevel: 'M' });
      } catch {
        canvas.hidden = true;
        panel.querySelector('span').textContent = 'QR unavailable. Use the Android APK link above.';
      }
    }
    if (!panel.hidden) panel.scrollIntoView({block: 'nearest'});
  });
  host.append(box);
}
