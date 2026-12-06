export const APP_CONFIG = {
  appName: 'Preço de Virada 2027',
  appSubtitle: 'Simulador comercial para conversão de preços 2026 → 01/01/2027',
  formulaVersion: '2026.12.05-v1',
  baseDate2027: '01/01/2027',
  maxUploadBytes: 10 * 1024 * 1024, // 10 MB
  acceptedExtensions: ['.xml', '.pdf', '.xlsx', '.xls', '.csv', '.png', '.jpg', '.jpeg', '.webp'],
  defaultCommercialConditions: {
    validityDays: 2,
    deliveryDays: 60,
    paymentTerms: '40% de entrada, 30% em 30 dias e 30% em 60 dias',
  },
} as const;
