import PDFDocument from 'pdfkit';

const CYRILLIC_MAP = {
  А: 'A', Б: 'B', В: 'V', Г: 'G', Д: 'D', Е: 'E', Ё: 'E', Ж: 'Zh', З: 'Z', И: 'I', Й: 'Y',
  К: 'K', Л: 'L', М: 'M', Н: 'N', О: 'O', П: 'P', Р: 'R', С: 'S', Т: 'T', У: 'U', Ф: 'F',
  Х: 'Kh', Ц: 'Ts', Ч: 'Ch', Ш: 'Sh', Щ: 'Shch', Ъ: '', Ы: 'Y', Ь: '', Э: 'E', Ю: 'Yu', Я: 'Ya',
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function toPdfSafeText(input) {
  if (!input) return '';
  return String(input)
    .split('')
    .map((ch) => (CYRILLIC_MAP[ch] !== undefined ? CYRILLIC_MAP[ch] : ch))
    .join('')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildContractData({
  settings,
  license,
  beat,
  order,
  priceOverride,
  isSample = false,
}) {
  const isExclusive = license.key === 'exclusive';
  const licensorName = settings.producerLegalName || settings.storeName || 'MIRAY STORE';
  const producerBrand = settings.storeName || 'MIRAY STORE';
  const licensorEmail = settings.contactEmail || 'contact@miraystore.com';

  const licenseeName = order?.artistName || '[ARTIST / LICENSEE LEGAL NAME]';
  const licenseeEmail = order?.email || '[ARTIST EMAIL]';
  const agreementCode = order?.orderCode || 'SAMPLE-PREVIEW';
  const effectiveDate = order?.createdAt
    ? new Date(order.createdAt).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });

  const beatTitle = beat?.title || '[SELECTED INSTRUMENTAL]';
  const beatMeta = beat
    ? `${beat.bpm} BPM | Key: ${beat.musicalKey} | Genre: ${beat.genre}`
    : 'Selected Beat from Catalog';
  const feeValue =
    priceOverride !== undefined && priceOverride !== null
      ? Number(priceOverride)
      : license.price !== null
      ? Number(license.price)
      : null;
  const feeDisplay = feeValue !== null ? `$${feeValue.toFixed(2)} USD` : 'Negotiated Exclusive Fee';

  const clauses = [
    {
      title: '1. GRANT OF RIGHTS',
      body: isExclusive
        ? `Licensor (${licensorName}) hereby grants Licensee (${licenseeName}) exclusive worldwide rights to record, mix, master, distribute, and commercially exploit one (1) new musical composition ("New Song") embodying the instrumental "${beatTitle}". Upon full payment, Licensor agrees to remove the instrumental from active storefront licensing.`
        : `Licensor (${licensorName}) hereby grants Licensee (${licenseeName}) a non-exclusive, non-transferable worldwide license to record, mix, master, distribute, and monetize one (1) new musical composition ("New Song") embodying the instrumental "${beatTitle}" under the ${license.name} tier.`,
    },
    {
      title: '2. DELIVERABLES & USAGE CAPS',
      body: `Included Files: ${license.format}. Commercial Audio Streams Cap: ${license.streamsCap}. Paid Distribution / Copies Cap: ${license.distributionCap}. Commercial Music Videos: ${license.musicVideos}. Radio & Live Performance Rights: ${license.radioRights}.`,
    },
    {
      title: '3. PUBLISHING & ROYALTY SPLIT (50% / 50%)',
      body: `Both Parties agree that the underlying musical composition of the New Song shall be co-owned on a fifty percent / fifty percent (50% / 50%) split between Licensor (${licensorName}) and Licensee (${licenseeName}) for both Writer's Share and Publisher's Share. Licensee agrees to register Licensor's 50% share with their Performing Rights Organization (BMI / ASCAP / SESAC / equivalent).`,
    },
    {
      title: '4. PRODUCER CREDIT',
      body: `Licensee shall accord prominent producer credit in all metadata, streaming platforms (Spotify, Apple Music, YouTube, SoundCloud), liner notes, and visual releases as: "Prod. by ${producerBrand}".`,
    },
    {
      title: '5. CONTENT ID & SAMPLE CLEARANCE',
      body: isExclusive
        ? `Licensee may register the finished New Song with YouTube Content ID and digital distribution fingerprinting services upon full execution and payment of this Exclusive Rights Agreement.`
        : `Because this is a Non-Exclusive Lease, Licensee is strictly prohibited from registering the instrumental or New Song with YouTube Content ID, Meta Rights Manager, or any automated audio-fingerprinting system that could issue copyright claims against Licensor or other licensed artists.`,
    },
    {
      title: '6. OWNERSHIP & TERM',
      body: isExclusive
        ? `Subject to Licensor's retained 50% publishing/writer's share, Licensee receives exclusive master use rights in perpetuity upon verified payment.`
        : `Licensor retains full ownership of the underlying instrumental composition and master recording. This license remains valid for ten (10) years from the Effective Date unless upgraded to a higher tier or Exclusive Rights.`,
    },
  ];

  return {
    isSample,
    isExclusive,
    agreementTitle: isExclusive
      ? 'EXCLUSIVE BEAT RIGHTS AGREEMENT'
      : `NON-EXCLUSIVE ${license.name.toUpperCase()} AGREEMENT`,
    agreementCode,
    effectiveDate,
    licensorName,
    producerBrand,
    licensorEmail,
    licenseeName,
    licenseeEmail,
    beatTitle,
    beatMeta,
    licenseName: license.name,
    feeDisplay,
    clauses,
  };
}

export function generateLicensePdfBuffer(params) {
  const data = buildContractData(params);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: 48, bottom: 48, left: 52, right: 52 },
      info: {
        Title: `${toPdfSafeText(data.agreementTitle)} - ${toPdfSafeText(data.beatTitle)}`,
        Author: toPdfSafeText(data.producerBrand),
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    // Header Banner
    doc.rect(0, 0, doc.page.width, 96).fill('#0A0A0B');
    doc
      .fillColor('#A1A1AA')
      .font('Helvetica-Bold')
      .fontSize(9)
      .text(toPdfSafeText(data.producerBrand).toUpperCase(), 52, 26, { characterSpacing: 2 });
    doc
      .fillColor('#FFFFFF')
      .font('Helvetica-Bold')
      .fontSize(17)
      .text(toPdfSafeText(data.agreementTitle), 52, 44);
    doc
      .fillColor('#D4D4D8')
      .font('Helvetica')
      .fontSize(9)
      .text(
        `Agreement Ref: #${toPdfSafeText(data.agreementCode)}   |   Effective Date: ${toPdfSafeText(
          data.effectiveDate
        )}${data.isSample ? '   |   SAMPLE PREVIEW' : ''}`,
        52,
        69
      );

    doc.y = 114;

    // Summary Metadata Grid Box
    const boxY = doc.y;
    doc
      .roundedRect(52, boxY, pageWidth, 88, 6)
      .fillAndStroke('#F4F4F5', '#E4E4E7');

    const leftColX = 64;
    const rightColX = 52 + pageWidth / 2 + 12;

    doc.fillColor('#71717A').font('Helvetica-Bold').fontSize(8);
    doc.text('LICENSOR (PRODUCER)', leftColX, boxY + 12);
    doc.text('LICENSEE (ARTIST)', rightColX, boxY + 12);

    doc.fillColor('#09090B').font('Helvetica-Bold').fontSize(10);
    doc.text(toPdfSafeText(data.licensorName), leftColX, boxY + 23, { width: pageWidth / 2 - 24 });
    doc.text(toPdfSafeText(data.licenseeName), rightColX, boxY + 23, { width: pageWidth / 2 - 24 });

    doc.fillColor('#52525B').font('Helvetica').fontSize(8.5);
    doc.text(toPdfSafeText(data.licensorEmail), leftColX, boxY + 36, { width: pageWidth / 2 - 24 });
    doc.text(toPdfSafeText(data.licenseeEmail), rightColX, boxY + 36, { width: pageWidth / 2 - 24 });

    doc.fillColor('#71717A').font('Helvetica-Bold').fontSize(8);
    doc.text('INSTRUMENTAL COMPOSITION', leftColX, boxY + 54);
    doc.text('LICENSE TIER & FEE', rightColX, boxY + 54);

    doc.fillColor('#09090B').font('Helvetica-Bold').fontSize(9.5);
    doc.text(
      `${toPdfSafeText(data.beatTitle)} (${toPdfSafeText(data.beatMeta)})`,
      leftColX,
      boxY + 65,
      { width: pageWidth / 2 - 24 }
    );
    doc.text(
      `${toPdfSafeText(data.licenseName)} — ${toPdfSafeText(data.feeDisplay)}`,
      rightColX,
      boxY + 65,
      { width: pageWidth / 2 - 24 }
    );

    doc.y = boxY + 104;

    // Legal Clauses
    for (const clause of data.clauses) {
      if (doc.y > 665) {
        doc.addPage();
      }
      doc
        .fillColor('#09090B')
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .text(toPdfSafeText(clause.title), 52, doc.y, { width: pageWidth });
      doc.moveDown(0.25);
      doc
        .fillColor('#27272A')
        .font('Helvetica')
        .fontSize(9)
        .text(toPdfSafeText(clause.body), 52, doc.y, {
          width: pageWidth,
          lineGap: 2.5,
          align: 'left',
        });
      doc.moveDown(0.75);
    }

    // Digital Signature Block
    if (doc.y > 670) {
      doc.addPage();
    }
    doc.moveDown(0.4);
    const sigY = doc.y;
    doc
      .moveTo(52, sigY)
      .lineTo(52 + pageWidth, sigY)
      .strokeColor('#D4D4D8')
      .stroke();

    doc.fillColor('#71717A').font('Helvetica-Bold').fontSize(8);
    doc.text('LICENSOR SIGNATURE', 52, sigY + 12);
    doc.text('LICENSEE ACKNOWLEDGMENT', rightColX, sigY + 12);

    doc.fillColor('#09090B').font('Helvetica-Oblique').fontSize(12);
    doc.text(toPdfSafeText(data.licensorName), 52, sigY + 26);
    doc.text(toPdfSafeText(data.licenseeName), rightColX, sigY + 26);

    doc.fillColor('#71717A').font('Helvetica').fontSize(8);
    doc.text(`Digitally executed via ${toPdfSafeText(data.producerBrand)}`, 52, sigY + 44);
    doc.text(`Date: ${toPdfSafeText(data.effectiveDate)}`, rightColX, sigY + 44);

    doc.end();
  });
}
