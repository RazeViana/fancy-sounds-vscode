// Ported from plugin.gd: base_volume_from_percentage / additional_db_from_percentage.
export function baseVolumeDb(percent: number): number {
  return -80 + (0 - -80) * (percent / 100);
}

export function interfaceAdjustmentDb(percent: number): number {
  if (percent <= 0) return -80;
  return 20 * Math.log10(percent / 100);
}

export function multiplierDb(mult: number): number {
  return 20 * Math.log10(mult);
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}
