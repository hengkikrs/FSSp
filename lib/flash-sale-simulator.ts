export type DryRunStage =
  | 'FLASH_SALE_LIST'
  | 'PRODUCT_PAGE'
  | 'VARIANT_SHEET'
  | 'CAPTCHA_CHALLENGE'
  | 'CHECKOUT_REVIEW'
  | 'USER_CONFIRMED_DRY_RUN';

export interface SimulatedOcrHit {
  stage: DryRunStage;
  detectedText: string;
  confidence: number;
  centerX: number;
  centerY: number;
  actionBlocked: boolean;
  reason: string;
}

export interface DryRunStepOutcome {
  nextStage: DryRunStage;
  ocrHit: SimulatedOcrHit;
  logMessageId: string;
  logMessageEn: string;
}

/**
 * Computes the dynamic OCR bounding-box center on a 1080x2340 simulated Android screen
 * as the page scrolls, demonstrating scroll-independent text targeting without fixed coordinates.
 */
export function computeDynamicOcrPosition(
  stage: DryRunStage,
  scrollOffsetPx: number
): SimulatedOcrHit {
  const clampedScroll = Math.max(0, Math.min(600, Math.round(scrollOffsetPx)));

  switch (stage) {
    case 'FLASH_SALE_LIST':
      return {
        stage,
        detectedText: 'BAKPIA JUWARA SATOE [ Isi 15 ]',
        confidence: 0.97,
        centerX: 690,
        centerY: Math.max(360, 1080 - clampedScroll),
        actionBlocked: false,
        reason: 'OCR membaca judul produk langsung pada daftar Flash Sale (berubah sesuai guliran layar).',
      };
    case 'PRODUCT_PAGE':
      return {
        stage,
        detectedText: 'Beli Dengan Voucher',
        confidence: 0.96,
        centerX: 815,
        // Bottom sticky CTA shifts slightly with banner/scroll state
        centerY: 2210 - Math.round(clampedScroll * 0.15),
        actionBlocked: false,
        reason: 'OCR mendeteksi tombol "Beli Dengan Voucher" di layar produk tanpa koordinat tetap.',
      };
    case 'VARIANT_SHEET':
      return {
        stage,
        detectedText: 'Beli Sekarang',
        confidence: 0.95,
        centerX: 540,
        centerY: 2180 - Math.round(clampedScroll * 0.1),
        actionBlocked: false,
        reason: 'OCR mendeteksi tombol "Beli Sekarang" setelah varian dipilih.',
      };
    case 'CAPTCHA_CHALLENGE':
      return {
        stage,
        detectedText: 'Geser untuk verifikasi',
        confidence: 0.98,
        centerX: 540,
        centerY: 1180,
        actionBlocked: true,
        reason: 'SAFE STOP: Tantangan CAPTCHA terdeteksi. Otomasi dijeda; pengguna harus menggeser slider manual.',
      };
    case 'CHECKOUT_REVIEW':
      return {
        stage,
        detectedText: 'Buat Pesanan (Diblokir Otomatis)',
        confidence: 0.99,
        centerX: 840,
        centerY: 2230,
        actionBlocked: true,
        reason: 'BATAS KONFIRMASI MANUAL: Asisten berhenti sebelum pembayaran akhir. Klik manual diperlukan.',
      };
    case 'USER_CONFIRMED_DRY_RUN':
      return {
        stage,
        detectedText: 'Simulasi Selesai (0 Transaksi Nyata)',
        confidence: 1.0,
        centerX: 540,
        centerY: 1170,
        actionBlocked: true,
        reason: 'Simulasi dry-run dikonfirmasi secara manual oleh pengguna.',
      };
  }
}

/**
 * Advances the interactive dry-run Flash Sale simulator by one supervised OCR step.
 * Always stops on CAPTCHA_CHALLENGE (never bypasses) and always stops at CHECKOUT_REVIEW
 * (never auto-clicks Buat Pesanan / payment).
 */
export function advanceDryRunStep(params: {
  currentStage: DryRunStage;
  scrollOffsetPx: number;
  injectCaptcha: boolean;
  captchaSolvedManually: boolean;
}): DryRunStepOutcome {
  const { currentStage, scrollOffsetPx, injectCaptcha, captchaSolvedManually } = params;
  const hit = computeDynamicOcrPosition(currentStage, scrollOffsetPx);

  if (currentStage === 'FLASH_SALE_LIST') {
    return {
      nextStage: 'PRODUCT_PAGE',
      ocrHit: hit,
      logMessageId: `OCR menemukan "${hit.detectedText}" @ (${hit.centerX}, ${hit.centerY}) -> membuka halaman produk.`,
      logMessageEn: `OCR found "${hit.detectedText}" @ (${hit.centerX}, ${hit.centerY}) -> opened product page.`,
    };
  }

  if (currentStage === 'PRODUCT_PAGE') {
    return {
      nextStage: 'VARIANT_SHEET',
      ocrHit: hit,
      logMessageId: `OCR mengetuk "${hit.detectedText}" @ (${hit.centerX}, ${hit.centerY}) -> membuka panel varian.`,
      logMessageEn: `OCR tapped "${hit.detectedText}" @ (${hit.centerX}, ${hit.centerY}) -> opened variant sheet.`,
    };
  }

  if (currentStage === 'VARIANT_SHEET') {
    if (injectCaptcha && !captchaSolvedManually) {
      const capHit = computeDynamicOcrPosition('CAPTCHA_CHALLENGE', scrollOffsetPx);
      return {
        nextStage: 'CAPTCHA_CHALLENGE',
        ocrHit: capHit,
        logMessageId: `OCR mengetuk "${hit.detectedText}" -> layar memunculkan CAPTCHA. SAFE STOP aktif: geser CAPTCHA secara manual.`,
        logMessageEn: `OCR tapped "${hit.detectedText}" -> CAPTCHA appeared. SAFE STOP active: slide CAPTCHA manually.`,
      };
    }
    return {
      nextStage: 'CHECKOUT_REVIEW',
      ocrHit: hit,
      logMessageId: `OCR mengetuk "${hit.detectedText}" @ (${hit.centerX}, ${hit.centerY}) -> tiba di Tinjauan Checkout. Menunggu konfirmasi & pembayaran manual Anda.`,
      logMessageEn: `OCR tapped "${hit.detectedText}" @ (${hit.centerX}, ${hit.centerY}) -> reached Checkout Review. Waiting for your manual confirmation & payment.`,
    };
  }

  if (currentStage === 'CAPTCHA_CHALLENGE') {
    if (!captchaSolvedManually) {
      return {
        nextStage: 'CAPTCHA_CHALLENGE',
        ocrHit: hit,
        logMessageId: 'Diblokir aman: geser slider CAPTCHA secara manual terlebih dahulu sebelum melanjutkan ke Checkout.',
        logMessageEn: 'Safely blocked: complete the CAPTCHA slider manually before continuing to Checkout.',
      };
    }
    return {
      nextStage: 'CHECKOUT_REVIEW',
      ocrHit: computeDynamicOcrPosition('CHECKOUT_REVIEW', scrollOffsetPx),
      logMessageId: 'CAPTCHA diselesaikan manual oleh pengguna -> masuk Tinjauan Checkout. Menunggu konfirmasi manual.',
      logMessageEn: 'CAPTCHA solved manually by user -> entered Checkout Review. Waiting for manual confirmation.',
    };
  }

  return {
    nextStage: currentStage,
    ocrHit: hit,
    logMessageId:
      'Batas keamanan: bot tidak pernah mengklik "Buat Pesanan" atau pembayaran secara otomatis. Gunakan tombol konfirmasi manual.',
    logMessageEn:
      'Safety boundary: the assistant never auto-clicks "Place Order" or payment. Use the manual confirmation button.',
  };
}
