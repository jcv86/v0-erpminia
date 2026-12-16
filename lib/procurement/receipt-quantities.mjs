// Exact wire validation in millionths; do not round user quantities.
function micros(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = String(value).trim();
  if (!/^[0-9]{1,14}(?:\.[0-9]{1,6})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  return BigInt(whole) * BigInt(1000000) + BigInt(fraction.padEnd(6, '0'));
}
export function receiptQuantityError(line) {
  if (!line || typeof line !== 'object') return 'Línea de recepción inválida.';
  const received = micros(line.quantity_received);
  const accepted = micros(line.quantity_accepted ?? 0);
  const rejected = micros(line.quantity_rejected ?? 0);
  if (received === null || received <= BigInt(0)) return 'Cada cantidad recibida debe ser positiva, con hasta seis decimales.';
  if (accepted === null || rejected === null) return 'Aceptado y rechazado deben ser cantidades no negativas, con hasta seis decimales.';
  if (accepted + rejected !== received) return 'Aceptado + rechazado debe coincidir exactamente con recibido.';
  return null;
}
