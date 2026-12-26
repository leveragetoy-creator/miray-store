import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SIGNATURE_PATH = path.join(__dirname, 'assets', 'miray-signature.png');

function findUnicodeFontPair() {
  const candidates = [
    [
      path.join(__dirname, 'assets', 'DejaVuSans.ttf'),
      path.join(__dirname, 'assets', 'DejaVuSans-Bold.ttf'),
    ],
    [
      '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    ],
    [
      '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
      '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    ],
    [
      'C:\\Windows\\Fonts\\arial.ttf',
      'C:\\Windows\\Fonts\\arialbd.ttf',
    ],
  ];
  for (const [regular, bold] of candidates) {
    if (fs.existsSync(regular)) {
      return {
        regular,
        bold: fs.existsSync(bold) ? bold : regular,
      };
    }
  }
  return null;
}

const UNICODE_FONTS = findUnicodeFontPair();

const CYRILLIC_MAP = {
  А: 'A', Б: 'B', В: 'V', Г: 'G', Д: 'D', Е: 'E', Ё: 'E', Ж: 'Zh', З: 'Z', И: 'I', Й: 'Y',
  К: 'K', Л: 'L', М: 'M', Н: 'N', О: 'O', П: 'P', Р: 'R', С: 'S', Т: 'T', У: 'U', Ф: 'F',
  Х: 'Kh', Ц: 'Ts', Ч: 'Ch', Ш: 'Sh', Щ: 'Shch', Ъ: '', Ы: 'Y', Ь: '', Э: 'E', Ю: 'Yu', Я: 'Ya',
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function toPdfSafeText(input, supportsUnicode = false) {
  if (!input) return '';
  if (supportsUnicode) {
    return String(input)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }
  return String(input)
    .split('')
    .map((ch) => (CYRILLIC_MAP[ch] !== undefined ? CYRILLIC_MAP[ch] : ch))
    .join('')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export const CURRENT_LICENSE_REVISION = 'v2';

/**
 * Formats how a specific deliverable file (wav / stems) is fulfilled based on
 * the real order item or beat deliveryPlan (auto on order page vs manual email).
 */
function formatExtraFileDeliveryClause(kind, deliveryPlan) {
  const autoFiles = Array.isArray(deliveryPlan?.autoFiles) ? deliveryPlan.autoFiles : null;
  const manualFiles = Array.isArray(deliveryPlan?.manualFiles) ? deliveryPlan.manualFiles : null;
  if (manualFiles && manualFiles.includes(kind)) {
    return "sent separately by Licensor to Licensee's order email after payment confirmation";
  }
  if (autoFiles && autoFiles.includes(kind)) {
    return 'unlocked on the order page and by email after owner payment confirmation';
  }
  if (deliveryPlan?.fulfillmentMode === 'manual_extra') {
    return "sent separately by Licensor to Licensee's order email after payment confirmation";
  }
  if (deliveryPlan?.fulfillmentMode === 'auto') {
    return 'unlocked on the order page and by email after owner payment confirmation';
  }
  return "delivered via the order page when hosted on the server, or sent separately by Licensor to Licensee's order email after payment confirmation";
}

export function buildContractData({
  settings,
  license,
  beat,
  order,
  priceOverride,
  licenseRevision = 'v1',
  deliveryPlan = null,
  isSample = false,
}) {
  const rev = String(licenseRevision || 'v1').trim().toLowerCase();
  const isV2 = rev !== 'v1';
  const tierKey = license.key || 'mp3';
  const isExclusive = tierKey === 'exclusive';
  const isUnlimited = tierKey === 'unlimited';
  const wavDeliveryText = formatExtraFileDeliveryClause('wav', deliveryPlan);
  const stemsDeliveryText = formatExtraFileDeliveryClause('stems', deliveryPlan);

  const producerAlias = 'MIRAY';
  const licensorLegalName = settings.producerLegalName || 'MIRAY';
  const producerBrand = settings.storeName || 'MIRAY PRODUCTION';
  const licensorEmail = settings.contactEmail || 'leverage.toy@gmail.com';

  const licenseeName = order?.artistName || '[ARTIST STAGE NAME / LEGAL NAME]';
  const licenseeEmail = order?.email || '[ARTIST EMAIL]';
  const agreementCode = order?.orderCode || 'SAMPLE-PREVIEW';

  const effectiveDateObj = order?.createdAt ? new Date(order.createdAt) : new Date();
  const effectiveDate = effectiveDateObj.toLocaleDateString('en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const beatTitle = beat?.title || '[BEAT TITLE]';
  const beatMeta = beat
    ? `${beat.bpm} BPM | Key: ${beat.musicalKey} | ${beat.genre}`
    : 'Original Beat Production';

  const feeValue =
    priceOverride !== undefined && priceOverride !== null
      ? Number(priceOverride)
      : license.price !== null
      ? Number(license.price)
      : null;
  const feeDisplay =
    feeValue !== null ? `$${feeValue.toFixed(2)} USD` : 'Negotiated Exclusive Fee';

  let agreementTitle = 'STANDARD NON-EXCLUSIVE BEAT LICENSE';
  let agreementSubtitle = `Commercial Recording Agreement • ${license.name} (${license.format})`;
  let rightsSummary = `${license.name} (${license.streamsCap} Limit)`;
  let preamble = `This License Agreement (the "Agreement") is made and effective as of ${effectiveDate} (the "Effective Date"), by and between ${producerAlias} (hereinafter "Licensor") and ${licenseeName} (hereinafter "Licensee"). Licensor warrants that it owns and controls the copyright in the original instrumental composition entitled "${beatTitle}" (the "Composition"). The parties agree as follows:`;
  let clauses = [];

  if (isExclusive) {
    agreementTitle = 'EXCLUSIVE BEAT OWNERSHIP & TRANSFER AGREEMENT';
    agreementSubtitle = 'Complete Buyout & Master Transfer • Exclusive Rights';
    rightsSummary = 'Exclusive Rights Agreement (Retired from Market • 100% Master Ownership)';
    preamble = `This Exclusive Rights Agreement (the "Agreement") is entered into on ${effectiveDate} (the "Effective Date"), by and between ${producerAlias} (hereinafter "Licensor / Seller") and ${licenseeName} (hereinafter "Licensee / Purchaser"). WHEREAS, Licensor is the sole author and copyright owner of the original musical work entitled "${beatTitle}" (the "Composition"); and WHEREAS, Licensee desires to acquire exclusive master exploitation rights in the Composition. The parties agree as follows:`;
    clauses = [
      {
        title: '1. GRANT OF EXCLUSIVE RIGHTS',
        body: `Licensor hereby sells, assigns, and transfers to Licensee the EXCLUSIVE, perpetual, worldwide right to commercially exploit, record vocals, distribute, manufacture, broadcast, synchronize, and monetize sound recordings embodying the Composition.`,
      },
      {
        title: '2. PERMANENT RETIREMENT FROM MARKET',
        body: `Immediately upon receipt of the agreed Purchase Price, Licensor warrants and covenants that:\n• The Composition shall be permanently retired and removed from public sale across all platforms (BeatStars, YouTube, website, catalog);\n• Licensor shall NEVER sell, lease, or license the Composition to any third party in the future;\n• Prior Non-Exclusive Licenses: Licensee acknowledges that non-exclusive licenses sold prior to the Effective Date remain legally valid until their contractual terms expire.`,
      },
      {
        title: '3. COMMERCIAL SCOPE (UNLIMITED EXPLOITATION)',
        body: `Licensee's rights under this Agreement are UNLIMITED across all mediums and territories worldwide in perpetuity:\n• Unlimited Commercial Sales, Digital Downloads, and Worldwide Streaming (Spotify, Apple Music, etc.);\n• Unlimited Commercial Music Videos and Sync Licensing (Films, TV, Commercials, Video Games);\n• Unlimited Terrestrial & Satellite Radio Broadcasting;\n• Worldwide Live Concert Tours and Public Performance Royalties;\n• Right to assign or sub-license the Master Recording to major or independent record labels.`,
      },
      {
        title: '4. DELIVERABLES',
        body: isV2
          ? `Licensor shall deliver to Licensee:\n1. Clean Untagged MP3 Master Audio File and 24-bit Uncompressed Master Stereo WAV (Untagged);\n2. Full Multi-track Audio Stems / Trackouts packaged as a ZIP Archive in 24-bit WAV;\n3. Original MIDI Files (when available) and Project BPM / Key Information (${beatMeta}), together with this personalized Exclusive Rights Agreement PDF upon owner payment confirmation.`
          : `Licensor shall deliver to Licensee:\n1. 24-bit Uncompressed Master Stereo WAV (Untagged);\n2. Full Multi-track Audio Stems / Trackouts in 24-bit WAV;\n3. Original MIDI Files and Project BPM / Key Information (${beatMeta}).`,
      },
      {
        title: "5. PUBLISHING & SONGWRITING SPLITS (50/50 WRITER'S SHARE)",
        body: `Notwithstanding the transfer of master recording exclusivity, the underlying musical composition retains mandatory moral authorship and songwriter equity. Publishing and Performing Rights (PRO) splits shall be registered as follows:\n• ${producerAlias} (Composer / Producer Share): 50.00% Writer's Share\n• ${licenseeName} (Author / Lyrics Share): 50.00% Writer's Share\n• Publisher's Share: Controlled 100% by Licensee or Licensee's designated publishing company.\nNeither party shall alter the 50% Composer Writer's Share of ${producerAlias} on any official Split Sheet or PRO filing.`,
      },
      {
        title: '6. MANDATORY PRODUCTION CREDIT',
        body: `Licensee guarantees that Licensor shall receive proper production credit on all releases, digital metadata, streaming descriptions, and physical liner notes in the format: "Produced by ${producerAlias}" or "(Prod. by ${producerAlias})".`,
      },
      {
        title: '7. WARRANTIES & INDEMNIFICATION',
        body: `Licensor warrants that the Composition is an original work composed by ${producerAlias}. Licensee is solely responsible for clearing any independent vocal samples or interpolated compositions added by Licensee and agrees to indemnify Licensor against any third-party claims.`,
      },
    ];
  } else if (isUnlimited) {
    agreementTitle = 'UNLIMITED NON-EXCLUSIVE BEAT LICENSE';
    agreementSubtitle = 'Commercial Recording Agreement • Unlimited WAV + Stems Tier';
    rightsSummary = 'Unlimited Non-Exclusive Lease (Full Stems + Unlimited Streams)';
    preamble = `This Unlimited License Agreement (the "Agreement") is entered into on ${effectiveDate} (the "Effective Date"), by and between ${producerAlias} (hereinafter "Licensor") and ${licenseeName} (hereinafter "Licensee"). Licensor owns and controls the copyright in the original instrumental composition entitled "${beatTitle}" (the "Composition"). The parties agree as follows:`;
    clauses = [
      {
        title: '1. GRANT OF UNLIMITED LICENSE',
        body: `Licensor hereby grants to Licensee a non-exclusive, non-transferable, perpetual worldwide license to record, synchronize, duplicate, manufacture, and distribute one (1) derivative master sound recording embodying the Composition (the "Master Recording").`,
      },
      {
        title: '2. UNLIMITED COMMERCIAL RIGHTS GRANTED',
        body: `Under this Unlimited Tier, Licensee is granted the following unconstrained rights:\n• Audio Streaming: UNLIMITED audio streams across all digital platforms (Spotify, Apple Music, YouTube Music, Tidal, Amazon, etc.).\n• Physical & Digital Sales: UNLIMITED physical copies (CDs, vinyl, tapes) and paid digital downloads worldwide.\n• Music Videos & Monetization: UNLIMITED monetized music videos across YouTube, TikTok, Instagram, and social platforms.\n• Public Performances: UNLIMITED commercial and for-profit live performances, concert tours, and club shows.\n• Radio Broadcasting: Terrestrial and satellite radio broadcasting on up to twenty (20) radio stations.`,
      },
      {
        title: '3. FILES & DELIVERABLES',
        body: isV2
          ? `Licensor shall deliver to Licensee:\n1. Clean Untagged MP3 Master Audio File (unlocked on the order page and by email after owner payment confirmation, together with this personalized PDF License Agreement);\n2. 24-bit Studio Quality WAV Master Audio File (Untagged) (${wavDeliveryText});\n3. Full Individual Audio Stems / Trackouts packaged as a ZIP Archive (separated tracks for professional mixing and mastering; ${stemsDeliveryText}).`
          : `Licensor shall deliver to Licensee:\n1. 24-bit Studio Quality WAV Master Audio File (Untagged);\n2. Full Individual Audio Stems / Trackouts (Separated tracks for professional mixing and mastering).`,
      },
      {
        title: '4. NON-EXCLUSIVITY',
        body: `This license is non-exclusive. Licensor retains full underlying copyright in the Composition and reserves the right to continue licensing the Composition to other artists until an Exclusive Agreement has been executed.`,
      },
      {
        title: '5. PRODUCTION CREDIT OBLIGATION',
        body: `Licensee shall prominently credit Licensor as the sole producer on all releases, streaming titles, metadata, packaging, and descriptions: "Produced by ${producerAlias}" or "(Prod. by ${producerAlias})".`,
      },
      {
        title: '6. PUBLISHING & ROYALTIES (SPLIT SHEET)',
        body: `All publishing, public performance, and songwriting royalties collected through Performing Rights Organizations (BMI, ASCAP, PRS, RAO) shall be divided strictly as follows:\n• Music (Composer / Producer Share): 50.00% to ${producerAlias}\n• Lyrics (Author / Performer Share): 50.00% to ${licenseeName}\n• Mechanical Royalties: Collected 100% by Licensee on the completed Master Recording.`,
      },
      {
        title: '7. CONTENT ID COMPLIANCE',
        body: `Licensee may monetize the finished Master Recording on digital video platforms. However, Licensee shall NOT register the raw instrumental composition with automated Content ID fingerprinting systems that trigger false copyright strikes against Licensor's original instrumental.`,
      },
      {
        title: '8. INDEMNIFICATION & GOVERNING LAW',
        body: `Licensee agrees to indemnify and hold harmless Licensor against any legal actions or claims arising from the lyrical content or unauthorized third-party samples added by Licensee. This Agreement is governed by applicable international copyright laws.`,
      },
    ];
  } else {
    // Standard Non-Exclusive Beat License (MP3 Lease, WAV Lease, Trackout Stems)
    agreementTitle = 'STANDARD NON-EXCLUSIVE BEAT LICENSE';
    agreementSubtitle =
      tierKey === 'stems'
        ? 'Commercial Recording Agreement • Trackout Stems Tier'
        : 'Commercial Recording Agreement • Basic MP3/WAV Tier';
    rightsSummary = `${license.name} — Non-Exclusive Lease (${license.streamsCap} Limit)`;
    clauses = [
      {
        title: '1. GRANT OF RIGHTS (MASTER USE)',
        body: `Licensor hereby grants to Licensee a non-exclusive, non-transferable, worldwide license to record original vocal lyrics over the Composition to create one (1) new derivative master sound recording (the "New Song").`,
      },
      {
        title: '2. PERMITTED COMMERCIAL LIMITS',
        body: `Licensee shall have the following limited commercial usage rights for the New Song:\n• Audio Streaming: Up to ${license.streamsCap} across all Digital Service Providers (Spotify, Apple Music, YouTube Music, Tidal, Amazon, etc.).\n• Physical & Digital Distribution: Up to ${license.distributionCap} across physical units (CDs, vinyl, tapes) or paid digital downloads.\n• Music Video: ${license.musicVideos}.\n• Broadcasting & Live Performances: ${license.radioRights}.`,
      },
      {
        title: '3. MANDATORY UPGRADE CONDITION',
        body: `Should the New Song exceed ${license.streamsCap} or ${license.distributionCap}, Licensee is contractually required to purchase an Unlimited License or Exclusive Rights upgrade from Licensor. Failure to upgrade renders subsequent streams unlicensed and actionable under applicable copyright laws.`,
      },
      {
        title: '4. NON-EXCLUSIVITY & CONTINUED SALE',
        body: `This license is strictly non-exclusive. Licensor retains 100% of the underlying copyright in the Composition and reserves the unrestricted right to continue licensing, marketing, and selling the Composition to third-party artists worldwide.`,
      },
      {
        title: '5. PRODUCTION CREDIT',
        body: `Licensee agrees to prominently display production credits on all commercial distributions, DSP metadata, physical liner notes, and video titles in the following standard format: "Produced by ${producerAlias}" or "(Prod. by ${producerAlias})".`,
      },
      {
        title: '6. PUBLISHING & SONGWRITING ROYALTIES (50/50 SPLIT)',
        body: `The underlying musical work remains the intellectual property of ${producerAlias}. For Performing Rights Organizations (PRO) filings (BMI, ASCAP, PRS, RAO):\n• Music / Composition Writer's Share: 50.00% to ${producerAlias}\n• Lyrics / Vocals Writer's Share: 50.00% to ${licenseeName}\nLicensee does NOT own 100% of the publishing rights.`,
      },
      {
        title: '7. CONTENT ID & FINGERPRINTING',
        body: `Licensee agrees NOT to register the New Song or the underlying instrumental with automated Content ID / audio fingerprinting services (e.g. YouTube Content ID, Identify, TuneCore Content ID) that would trigger false copyright strikes against Licensor's original instrumental.`,
      },
      {
        title: '8. DELIVERY & WARRANTIES',
        body: isV2
          ? tierKey === 'wav'
            ? `Licensor shall deliver to Licensee:\n1. Clean Untagged MP3 Master Audio File (unlocked on the order page and by email after owner payment confirmation, together with this personalized PDF License Agreement);\n2. 24-bit Studio Quality WAV Master Audio File (Untagged) (${wavDeliveryText}).\nLicensee agrees to indemnify and hold Licensor harmless from any claims arising from the vocal content added by Licensee.`
            : tierKey === 'stems'
            ? `Licensor shall deliver to Licensee:\n1. Clean Untagged MP3 Master Audio File (unlocked on the order page and by email after owner payment confirmation, together with this personalized PDF License Agreement);\n2. 24-bit Studio Quality WAV Master Audio File (Untagged) (${wavDeliveryText});\n3. Full Individual Audio Stems / Trackouts packaged as a ZIP Archive (${stemsDeliveryText}).\nLicensee agrees to indemnify and hold Licensor harmless from any claims arising from the vocal content added by Licensee.`
            : `Licensor shall deliver to Licensee a Clean Untagged MP3 Master Audio File electronically on the order page and by email, together with this personalized PDF License Agreement, after owner confirmation of the agreed License Fee. Licensee agrees to indemnify and hold Licensor harmless from any claims arising from the vocal content added by Licensee.`
          : `The Composition shall be delivered electronically via secure download link or email attachment in ${license.format} format upon receipt of the agreed License Fee. Licensee agrees to indemnify and hold Licensor harmless from any claims arising from the vocal content added by Licensee.`,
      },
    ];
  }

  return {
    isSample,
    isExclusive,
    agreementTitle,
    agreementSubtitle,
    rightsSummary,
    preamble,
    agreementCode,
    effectiveDate,
    licensorName: `${producerAlias} (Legal: ${licensorLegalName})`,
    producerBrand,
    licensorEmail,
    licenseeName,
    licenseeEmail,
    beatTitle,
    beatMeta,
    licenseName: license.name,
    licenseRevision: String(licenseRevision || 'v1'),
    feeDisplay,
    hasSignatureImage: fs.existsSync(SIGNATURE_PATH),
    clauses,
  };
}

export function generateLicensePdfBuffer(params) {
  const data = buildContractData(params);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: 44, bottom: 44, left: 50, right: 50 },
      info: {
        Title: `${toPdfSafeText(data.agreementTitle)} - ${toPdfSafeText(data.beatTitle)}`,
        Author: 'MIRAY PRODUCTION',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    let supportsUnicode = false;
    let fontRegular = 'Helvetica';
    let fontBold = 'Helvetica-Bold';
    let fontItalic = 'Helvetica-Oblique';
    if (UNICODE_FONTS) {
      try {
        doc.registerFont('MirayRegular', UNICODE_FONTS.regular);
        doc.registerFont('MirayBold', UNICODE_FONTS.bold);
        fontRegular = 'MirayRegular';
        fontBold = 'MirayBold';
        fontItalic = 'MirayRegular';
        supportsUnicode = true;
      } catch {
        supportsUnicode = false;
      }
    }
    const fmt = (txt) => toPdfSafeText(txt, supportsUnicode);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    // Header Banner
    doc.rect(0, 0, doc.page.width, 94).fill('#0A0A0B');
    doc
      .fillColor('#A1A1AA')
      .font(fontBold)
      .fontSize(8.5)
      .text('MIRAY PRODUCTION  |  OFFICIAL MUSIC LICENSE', 50, 22, { characterSpacing: 1.5 });
    doc
      .fillColor('#FFFFFF')
      .font(fontBold)
      .fontSize(15)
      .text(fmt(data.agreementTitle), 50, 39, { width: pageWidth });
    doc
      .fillColor('#D4D4D8')
      .font(fontRegular)
      .fontSize(8.5)
      .text(
        `${fmt(data.agreementSubtitle)}   |   Ref: #${fmt(
          data.agreementCode
        )}   |   Terms: ${fmt(data.licenseRevision)}   |   Date: ${fmt(data.effectiveDate)}${
          data.isSample ? '   |   SAMPLE' : ''
        }`,
        50,
        64,
        { width: pageWidth }
      );

    doc.y = 108;

    // Summary Table Box (5 rows matching official MIRAY agreement)
    const rows = [
      ['LICENSOR (Producer):', `${fmt(data.licensorName)}  |  Email: ${fmt(data.licensorEmail)}`],
      ['LICENSEE (Artist):', `${fmt(data.licenseeName)}  |  Email: ${fmt(data.licenseeEmail)}`],
      ['MUSICAL COMPOSITION:', `"${fmt(data.beatTitle)}" (${fmt(data.beatMeta)})`],
      ['LICENSE TIER / RIGHTS:', fmt(data.rightsSummary)],
      ['CONSIDERATION (Fee):', `${fmt(data.feeDisplay)} (Payment confirmed upon execution)`],
    ];

    const rowHeight = 24;
    const tableHeight = rows.length * rowHeight + 10;
    const boxY = doc.y;

    doc
      .roundedRect(50, boxY, pageWidth, tableHeight, 5)
      .fillAndStroke('#F4F4F5', '#D4D4D8');

    rows.forEach(([label, val], idx) => {
      const y = boxY + 8 + idx * rowHeight;
      if (idx > 0) {
        doc
          .moveTo(58, y - 4)
          .lineTo(50 + pageWidth - 8, y - 4)
          .strokeColor('#E4E4E7')
          .lineWidth(0.5)
          .stroke();
      }
      doc.fillColor('#52525B').font(fontBold).fontSize(8).text(label, 60, y, { width: 135 });
      doc
        .fillColor('#09090B')
        .font(fontBold)
        .fontSize(8)
        .text(val, 198, y, { width: pageWidth - 156, height: rowHeight - 4, ellipsis: true });
    });

    doc.y = boxY + tableHeight + 12;

    // Preamble
    doc
      .fillColor('#27272A')
      .font(fontRegular)
      .fontSize(8.5)
      .text(fmt(data.preamble), 50, doc.y, {
        width: pageWidth,
        lineGap: 2,
      });
    doc.moveDown(0.75);

    // Legal Clauses
    for (const clause of data.clauses) {
      if (doc.y > 670) {
        doc.addPage();
      }
      doc
        .fillColor('#09090B')
        .font(fontBold)
        .fontSize(9)
        .text(fmt(clause.title), 50, doc.y, { width: pageWidth });
      doc.moveDown(0.2);

      const lines = clause.body.split('\n');
      for (const line of lines) {
        if (doc.y > 700) {
          doc.addPage();
        }
        const isBullet = line.trim().startsWith('•');
        doc
          .fillColor('#27272A')
          .font(fontRegular)
          .fontSize(8.5)
          .text(fmt(line.replace(/^•\s*/, '- ')), isBullet ? 60 : 50, doc.y, {
            width: isBullet ? pageWidth - 10 : pageWidth,
            lineGap: 1.8,
          });
      }
      doc.moveDown(0.55);
    }

    // Execution & Signatures Block
    if (doc.y > 615) {
      doc.addPage();
    }
    doc.moveDown(0.35);
    const sigTop = doc.y;
    doc
      .moveTo(50, sigTop)
      .lineTo(50 + pageWidth, sigTop)
      .strokeColor('#D4D4D8')
      .lineWidth(0.75)
      .stroke();

    doc
      .fillColor('#09090B')
      .font(fontBold)
      .fontSize(9)
      .text('EXECUTION & SIGNATURES', 50, sigTop + 10);

    const colWidth = pageWidth / 2 - 14;
    const leftX = 50;
    const rightX = 50 + pageWidth / 2 + 14;
    const labelY = sigTop + 26;

    doc.fillColor('#71717A').font(fontBold).fontSize(8);
    doc.text('LICENSOR (Producer):', leftX, labelY);
    doc.text('LICENSEE (Artist / Purchaser):', rightX, labelY);

    // Embed MIRAY handwritten signature image on Licensor side
    if (fs.existsSync(SIGNATURE_PATH)) {
      try {
        doc.image(SIGNATURE_PATH, leftX, labelY + 12, { height: 42 });
      } catch {
        doc.fillColor('#09090B').font(fontItalic).fontSize(14).text('MIRAY', leftX, labelY + 24);
      }
    } else {
      doc.fillColor('#09090B').font(fontItalic).fontSize(14).text('MIRAY', leftX, labelY + 24);
    }

    // Signature lines
    const lineY = labelY + 58;
    doc
      .moveTo(leftX, lineY)
      .lineTo(leftX + colWidth - 10, lineY)
      .strokeColor('#52525B')
      .lineWidth(0.75)
      .stroke();
    doc
      .moveTo(rightX, lineY)
      .lineTo(rightX + colWidth - 10, lineY)
      .strokeColor('#52525B')
      .lineWidth(0.75)
      .stroke();

    if (!data.isSample) {
      doc
        .fillColor('#09090B')
        .font(fontItalic)
        .fontSize(10.5)
        .text(fmt(data.licenseeName), rightX + 4, lineY - 18, { width: colWidth - 18, height: 16, ellipsis: true });
    }

    doc.fillColor('#09090B').font(fontBold).fontSize(8.5);
    doc.text('MIRAY - Producer', leftX, lineY + 6, { width: colWidth });
    doc.text(`${fmt(data.licenseeName)} - Artist`, rightX, lineY + 6, { width: colWidth });

    doc.fillColor('#52525B').font(fontRegular).fontSize(8);
    doc.text('Authorized Signing Officer', leftX, lineY + 18, { width: colWidth });
    doc.text('Authorized Signing Officer', rightX, lineY + 18, { width: colWidth });
    doc.text(`Date: ${fmt(data.effectiveDate)}`, leftX, lineY + 30, { width: colWidth });
    doc.text(
      `Date: ${data.isSample ? '______________, ' + new Date().getFullYear() : fmt(data.effectiveDate)}`,
      rightX,
      lineY + 30,
      { width: colWidth }
    );

    doc.end();
  });
}
