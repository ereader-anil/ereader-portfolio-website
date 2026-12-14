export interface TariffInput {
  name: string;
  version: number;
  pricePerKwh: number;
  fixedSessionFee: number;
  timePricePerMin: number;
  serviceFeePercent: number;
  taxPercent: number;
  currency?: string;
  todPeakMultiplier?: number;
  todPeakStartHour?: number;
  todPeakEndHour?: number;
}

export interface BillBreakdown {
  energyKwh: number;
  durationMinutes: number;
  effectivePricePerKwh: number;
  energyChargeNpr: number;
  timeChargeNpr: number;
  fixedFeeNpr: number;
  serviceFeeNpr: number;
  subtotalNpr: number;
  discountNpr: number;
  taxAmountNpr: number;
  totalAmountNpr: number;
  tariffSnapshot: {
    name: string;
    version: number;
    pricePerKwh: number;
    fixedSessionFee: number;
    timePricePerMin: number;
    serviceFeePercent: number;
    taxPercent: number;
    currency: string;
  };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Computes an immutable NPR billing breakdown for a charging session.
 * Energy Charge = Energy Consumed * Effective Price per kWh
 * Final Bill = Energy Charge + Time Charge + Fixed Fees + Service Fees + Applicable Taxes - Discounts
 */
export function calculateSessionBill(params: {
  energyDeliveredKwh: number;
  durationSeconds: number;
  tariff: TariffInput;
  discountNpr?: number;
  startTimeUtc?: Date;
}): BillBreakdown {
  const energyKwh = Math.max(0, Number(params.energyDeliveredKwh) || 0);
  const durationMinutes = Math.max(0, (Number(params.durationSeconds) || 0) / 60);
  const discountNpr = Math.max(0, Number(params.discountNpr) || 0);

  // Determine Nepal Standard Time (UTC+5:45) hour for Time-of-Day peak check
  let multiplier = 1;
  if (
    params.startTimeUtc &&
    params.tariff.todPeakMultiplier &&
    params.tariff.todPeakStartHour !== undefined &&
    params.tariff.todPeakEndHour !== undefined
  ) {
    const nstMs = params.startTimeUtc.getTime() + (5 * 60 + 45) * 60 * 1000;
    const nstHour = new Date(nstMs).getUTCHours();
    if (nstHour >= params.tariff.todPeakStartHour && nstHour < params.tariff.todPeakEndHour) {
      multiplier = params.tariff.todPeakMultiplier;
    }
  }

  const effectivePricePerKwh = round2(params.tariff.pricePerKwh * multiplier);
  const energyChargeNpr = round2(energyKwh * effectivePricePerKwh);
  const timeChargeNpr = round2(durationMinutes * (params.tariff.timePricePerMin || 0));
  const fixedFeeNpr = round2(params.tariff.fixedSessionFee || 0);
  const baseSubtotal = round2(energyChargeNpr + timeChargeNpr + fixedFeeNpr);
  const serviceFeeNpr = round2(baseSubtotal * ((params.tariff.serviceFeePercent || 0) / 100));
  const taxableAmount = Math.max(0, round2(baseSubtotal + serviceFeeNpr - discountNpr));
  const taxAmountNpr = round2(taxableAmount * ((params.tariff.taxPercent || 0) / 100));
  const totalAmountNpr = round2(taxableAmount + taxAmountNpr);

  return {
    energyKwh: Math.round(energyKwh * 1000) / 1000,
    durationMinutes: round2(durationMinutes),
    effectivePricePerKwh,
    energyChargeNpr,
    timeChargeNpr,
    fixedFeeNpr,
    serviceFeeNpr,
    subtotalNpr: round2(baseSubtotal + serviceFeeNpr),
    discountNpr: round2(discountNpr),
    taxAmountNpr,
    totalAmountNpr,
    tariffSnapshot: {
      name: params.tariff.name,
      version: params.tariff.version,
      pricePerKwh: effectivePricePerKwh,
      fixedSessionFee: fixedFeeNpr,
      timePricePerMin: params.tariff.timePricePerMin || 0,
      serviceFeePercent: params.tariff.serviceFeePercent || 0,
      taxPercent: params.tariff.taxPercent || 0,
      currency: params.tariff.currency || 'NPR',
    },
  };
}

