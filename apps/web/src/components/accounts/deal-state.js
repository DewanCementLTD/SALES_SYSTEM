// Deal sheet state for a badge (BR-INC-07): cancelled, posted, nothing earned, failed, or open.
/** @returns {[string, string]} [tone, label] */
export function dealState(s) {
  if (s.status === 'CANCELLED') return ['neutral', 'cancelled'];
  if (s.incentiveStatus === 'POSTED') return ['success', 'posted'];
  if (s.incentiveStatus === 'NONE') return ['neutral', 'nothing earned'];
  if (s.incentiveStatus === 'FAILED') return ['danger', 'run failed'];
  return ['info', 'open'];
}
