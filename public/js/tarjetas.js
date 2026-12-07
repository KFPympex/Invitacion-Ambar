// Repite la tarjeta 4 veces para llenar la hoja y permite imprimirla
const sheet = document.getElementById('sheet');
const card = sheet.firstElementChild;
for (let i = 1; i < 4; i++) sheet.append(card.cloneNode(true));

if (['localhost', '127.0.0.1'].includes(location.hostname)) document.getElementById('local-warning').hidden = false;

document.getElementById('print').addEventListener('click', () => window.print());
