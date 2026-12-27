// This isolated fallback runs even when the normal page or its preload failed.
const message = new URLSearchParams(location.hash.slice(1)).get('message')
if (message) document.getElementById('reason').textContent = message
for (const button of document.querySelectorAll('button')) button.onclick = () => window.close()
document.addEventListener('keydown', e => { if (e.key === 'Escape') window.close() })
