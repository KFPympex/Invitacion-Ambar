// Repite la tarjeta 4 veces para llenar la hoja y permite imprimirla
const sheet = document.getElementById('sheet');
const card = sheet.firstElementChild;
for (let i = 1; i < 4; i++) sheet.append(card.cloneNode(true));

if (['localhost', '127.0.0.1'].includes(location.hostname)) document.getElementById('local-warning').hidden = false;

// Cambia entre la noche estrellada y el fondo blanco
function applyStyle(style) {
  sheet.classList.toggle('is-noche', style === 'noche');
  for (const img of sheet.querySelectorAll('.sky')) img.src = `/assets/tarjeta-${style}.svg`;
}
for (const radio of document.querySelectorAll('input[name="style"]')) {
  radio.addEventListener('change', () => applyStyle(radio.value));
  if (radio.checked) applyStyle(radio.value); // el navegador puede recordar la elección al recargar
}

document.getElementById('print').addEventListener('click', () => window.print());
