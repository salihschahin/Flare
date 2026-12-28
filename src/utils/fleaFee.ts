export interface FleaFeeOptions {
  count?: number;
  Ti?: number;
  Tr?: number;
  intelligenceCenterLevel?: number;
  hideoutManagementLevel?: number;
}

/**
 * Exact Escape from Tarkov Flea Market fee formula (matching tarkov-dev).
 * Base formula: ceil(V0 * Ti * 4^P0 * Q + VR * Tr * 4^PR * Q) * IC
 */
export function calculateFleaFee(
  basePrice: number,
  sellPrice: number,
  options: FleaFeeOptions = {}
): number {
  if (!Number.isFinite(basePrice) || !Number.isFinite(sellPrice) || basePrice <= 0 || sellPrice <= 0) {
    return 0;
  }

  const Q = Math.max(1, options.count ?? 1);
  const Ti = options.Ti ?? 0.05;
  const Tr = options.Tr ?? 0.05;
  const icLevel = options.intelligenceCenterLevel ?? 0;
  const hideoutMgmt = options.hideoutManagementLevel ?? 0;

  let P0 = Math.log10(basePrice / sellPrice);
  let PR = Math.log10(sellPrice / basePrice);

  if (sellPrice < basePrice) {
    P0 = Math.pow(P0, 1.08);
  }
  if (sellPrice >= basePrice) {
    PR = Math.pow(PR, 1.08);
  }

  let IC = 1;
  if (icLevel >= 3) {
    IC = Math.max(0.01, 1 - (0.01 * hideoutMgmt + 1) * 0.3);
  }

  const raw = Math.ceil(basePrice * Ti * Math.pow(4, P0) * Q + sellPrice * Tr * Math.pow(4, PR) * Q) * IC;
  return Math.max(0, Math.round(raw));
}

export interface OptimalPriceResult {
  optimalPrice: number;
  optimalFee: number;
  optimalNet: number;
}

/**
 * Walks downward from startPrice to find the listing price maximizing net profit
 * (for high-markup items where Flea fee grows faster than listing price).
 */
export function findOptimalFleaPrice(
  basePrice: number,
  startPrice: number,
  options: FleaFeeOptions = {}
): OptimalPriceResult {
  if (basePrice <= 0 || startPrice <= 0) {
    return { optimalPrice: 0, optimalFee: 0, optimalNet: 0 };
  }
  const singleOpts = { ...options, count: 1 };
  const initialFee = calculateFleaFee(basePrice, startPrice, singleOpts);
  let bestPrice = Math.round(startPrice);
  let bestFee = initialFee;
  let bestNet = bestPrice - bestFee;

  const step = Math.max(100, Math.round(startPrice / 250));
  const minPrice = Math.max(1, Math.round(basePrice * 0.25));

  let worseStreak = 0;
  for (let p = bestPrice - step; p >= minPrice; p -= step) {
    const fee = calculateFleaFee(basePrice, p, singleOpts);
    const net = p - fee;
    if (net > bestNet) {
      bestPrice = p;
      bestFee = fee;
      bestNet = net;
      worseStreak = 0;
    } else if (p < basePrice && worseStreak > 5) {
      break;
    } else {
      worseStreak++;
    }
  }

  return {
    optimalPrice: bestPrice,
    optimalFee: bestFee,
    optimalNet: bestNet,
  };
}
