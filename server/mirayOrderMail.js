import { escapeHtml as esc } from './security.js';
import { formatMoneyCents } from './exchange.js';

const mono = "'Courier New',Courier,monospace";
const sans = 'Arial,Helvetica,sans-serif';
const gold = '#e9bd7a';
const cream = '#fff2de';
const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const clean = value => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();

// Tape-deck meter drawn with ordinary email cells. No external images or fonts.
function meter() {
  const ticks = Array.from({ length: 22 }, (_, i) =>
    `<td width="3" height="10" bgcolor="${i > 17 ? '#df4b33' : i > 12 ? '#ce995a' : '#836447'}"></td><td width="2"></td>`
  ).join('');
  return `<table ${table} aria-hidden="true"><tr>${ticks}</tr></table>`;
}

function normalizeDeliveryLink(link, en) {
  const rawLabel = clean(link?.label || '');
  const isPdf = link?.fileType === 'pdf' || link?.role === 'secondary' || /pdf|лиценз|license/i.test(rawLabel);
  let label = rawLabel;
  if (isPdf) {
    if (!label || /^(pdf[\s-]*лицензия|pdf[\s-]*license)$/i.test(label)) {
      label = en ? 'Download PDF License' : 'Скачать PDF-лицензию';
    }
  } else if (/^mp3$/i.test(label)) {
    label = en ? 'Download MP3' : 'Скачать MP3';
  } else if (/^wav$/i.test(label)) {
    label = en ? 'Download WAV' : 'Скачать WAV';
  } else if (/^(trackout\s*stems|stems)$/i.test(label)) {
    label = en ? 'Download Stems (ZIP)' : 'Скачать дорожки (ZIP)';
  } else if (/^(original\s*midi|midi)$/i.test(label)) {
    label = en ? 'Download Original MIDI' : 'Скачать Original MIDI';
  }
  return {
    url: String(link?.url || ''),
    label,
    role: isPdf ? 'secondary' : 'primary',
  };
}

function renderDeliveryButtons(links, en) {
  const normalized = (links || []).map((l) => normalizeDeliveryLink(l, en)).filter((l) => l.url && l.label);
  if (!normalized.length) return '';
  const rows = normalized
    .map((btn, idx) => {
      const isPrimary = btn.role === 'primary';
      const bg = isPrimary ? '#b72b1e' : '#261915';
      const border = isPrimary ? '#de533a' : gold;
      const color = isPrimary ? '#fffbf1' : cream;
      const padBottom = idx < normalized.length - 1 ? '8px' : '0';
      return `<tr><td style="padding:0 0 ${padBottom} 0">
        <table ${table} width="100%"><tr>
          <td align="center" bgcolor="${bg}" style="border-radius:4px;border:1px solid ${border};mso-padding-alt:13px 14px">
            <a href="${esc(btn.url)}" data-mail-cta="${isPrimary ? 'primary-download' : 'pdf-download'}" style="display:block;color:${color};padding:13px 14px;text-decoration:none;font:700 15px/20px ${sans};word-break:break-word">${esc(btn.label)} &nbsp;&#8595;</a>
          </td>
        </tr></table>
      </td></tr>`;
    })
    .join('');
  return `<table ${table} width="100%" style="margin-top:12px;table-layout:fixed">${rows}</table>`;
}

function mailFrame({
  locale,
  id,
  heading,
  subjectHeading,
  preheader,
  copy = [],
  total,
  amountLabel,
  rows = [],
  deliveryLayout = false,
  availableSectionTitle = '',
  manualSection = null,
  button = null,
  secondaryRecovery = null,
  footer = '',
  passcode = '',
}) {
  const en = locale === 'en';
  const itemRows = rows
    .map((row) => {
      const linksHtml = deliveryLayout
        ? renderDeliveryButtons(row.links, en)
        : (row.links || [])
            .map(
              ({ url, label }) =>
                `<a href="${esc(url)}" style="display:inline-block;margin:8px 14px 0 0;padding:5px 0;color:${gold};text-decoration:underline;font:700 14px/22px ${sans}">${esc(label)}</a>`
            )
            .join('');
      return `<tr>
    <td style="border-top:1px dashed #634735;padding:15px 0;word-break:break-word;overflow-wrap:anywhere">
      <strong style="display:block;font:700 17px/23px ${sans};color:${cream};word-break:break-word;overflow-wrap:anywhere">${esc(row.title)}</strong>
      ${row.detail ? `<div style="font:14px/21px ${sans};color:#d7c3ae;margin-top:3px;word-break:break-word">${esc(row.detail)}</div>` : ''}
      ${linksHtml}
    </td></tr>`;
    })
    .join('');

  const availableHeadingHtml = availableSectionTitle
    ? `<tr><td style="padding:2px 0 10px;font:700 12px/18px ${mono};color:${gold};letter-spacing:1.4px;text-transform:uppercase">${esc(availableSectionTitle)}</td></tr>`
    : '';

  const manualBoxHtml =
    manualSection && Array.isArray(manualSection.items) && manualSection.items.length > 0
      ? `<table ${table} width="100%" style="margin:10px 0 18px;table-layout:fixed">
          <tr>
            <td bgcolor="#221613" style="border:1px solid #6b4832;border-left:3px solid ${gold};border-radius:4px;padding:14px 16px;word-break:break-word;overflow-wrap:anywhere">
              <div style="font:700 12px/18px ${mono};color:${gold};letter-spacing:1.3px;text-transform:uppercase;margin:0 0 8px">${esc(manualSection.title)}</div>
              <p style="font:14px/21px ${sans};color:#e4d4c2;margin:0 0 10px;word-break:break-word">${esc(manualSection.lead)}</p>
              <table ${table} width="100%" style="table-layout:fixed">
                ${manualSection.items
                  .map(
                    (mi, i) => `<tr><td style="padding:${i > 0 ? '8px' : '0'} 0 0 0;border-top:${i > 0 ? '1px dashed #553729' : 'none'};word-break:break-word;overflow-wrap:anywhere">
                      <strong style="font:700 14px/20px ${sans};color:${cream};word-break:break-word">${esc(mi.title)}</strong>
                      <div style="font:13px/19px ${sans};color:#d7c3ae;margin-top:2px;word-break:break-word">${esc(mi.license)} — <span style="color:${gold};font-weight:700">${esc(mi.formatsText)}</span></div>
                    </td></tr>`
                  )
                  .join('')}
              </table>
            </td>
          </tr>
        </table>`
      : '';

  const secondaryRecoveryHtml = secondaryRecovery
    ? `<tr><td style="padding:14px 20px 22px;border-top:1px solid #3c261d;font:13px/20px ${sans};color:#c8b3a0;word-break:break-word">
        ${secondaryRecovery.note ? `<p style="margin:0 0 8px;font:13px/20px ${sans};color:#c8b3a0">${esc(secondaryRecovery.note)}</p>` : ''}
        ${
          secondaryRecovery.url
            ? `<p style="margin:0;font:13px/20px ${sans};color:#d7c3ae">${esc(secondaryRecovery.prefix)} <a href="${esc(secondaryRecovery.url)}" data-mail-cta="secondary-recovery" style="color:${gold};text-decoration:underline;font-weight:700">${esc(secondaryRecovery.label)} &rarr;</a></p>`
            : ''
        }
      </td></tr>`
    : `<tr><td style="padding:17px 20px 22px;font:13px/20px ${sans};color:#c8b3a0;word-break:break-word">${esc(footer)}</td></tr>`;

  const html = `<!DOCTYPE html>
<html lang="${en ? 'en' : 'ru'}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(heading)}</title></head>
<body bgcolor="#0d0a09" style="background:#0d0a09;margin:0;padding:0">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;opacity:0;overflow:hidden;mso-hide:all">${esc(preheader)}</div>
<table ${table} width="100%" bgcolor="#0d0a09"><tr><td align="center" style="padding:20px 10px">
<!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
<table ${table} width="100%" align="center" bgcolor="#191210" style="width:100%;max-width:560px;border:1px solid #553729;border-top:3px solid ${gold};border-radius:5px;table-layout:fixed">
<tr><td bgcolor="#311614" style="padding:21px 20px 17px;border-bottom:1px solid #553729">
<table ${table} width="100%"><tr><td style="font:900 24px/26px ${sans};color:${cream};letter-spacing:-1px">MIRAY<span style="color:#f05940">.</span></td>
<td align="right" style="font:700 14px/21px ${mono};color:${gold}">${esc(id)}</td></tr>
<tr><td style="padding-top:6px;color:${gold};font:11px/16px ${mono};letter-spacing:2px">BEAT STORE</td><td align="right" style="padding-top:6px">${meter()}</td></tr></table>
</td></tr>
<tr><td style="padding:22px 20px 0">
<h1 style="font:700 26px/31px ${sans};color:${cream};letter-spacing:-0.6px;margin:0 0 12px;word-break:break-word">${esc(heading)}</h1>
${copy.filter(Boolean).map(p => `<p style="font:15px/23px ${sans};color:#e4d4c2;word-break:break-word;margin:0 0 15px">${esc(p)}</p>`).join('')}
${passcode ? `<div style="font:700 30px/42px ${mono};color:${gold};letter-spacing:6px;margin:8px 0 16px">${esc(passcode)}</div>` : ''}
<table ${table} width="100%" style="table-layout:fixed">${availableHeadingHtml}${itemRows}
${total ? `<tr><td style="padding:15px 0 19px;border-top:1px dashed #634735">
<table ${table} width="100%"><tr>
<td style="font:14px/20px ${sans};color:#dfc5ac;padding-right:6px">${esc(amountLabel)}</td>
<td align="right" style="font:700 22px/28px ${mono};color:${gold}">${esc(total)}</td>
</tr></table></td></tr>` : ''}
</table>
${manualBoxHtml}
${button ? `<table ${table} width="100%"><tr>
<td align="center" bgcolor="#b72b1e" style="border-radius:4px;border:1px solid #de533a;mso-padding-alt:14px">
<a href="${esc(button.url)}" style="display:block;color:#fffbf1;padding:14px 10px;text-decoration:none;font:700 16px/22px ${sans}">${esc(button.label)} &nbsp;&#8594;</a>
</td></tr></table>` : ''}
</td></tr>
${secondaryRecoveryHtml}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;

  const textRows = rows.map((r) => {
    const formattedLinks = (r.links || []).map((l) => {
      const n = deliveryLayout ? normalizeDeliveryLink(l, en) : { label: l.label, url: l.url };
      return `${n.label}: ${n.url}`;
    });
    return [r.title, r.detail, ...formattedLinks].filter(Boolean).join('\n');
  });

  const manualText =
    manualSection && Array.isArray(manualSection.items) && manualSection.items.length > 0
      ? [
          manualSection.title.toUpperCase(),
          manualSection.lead,
          ...manualSection.items.map((mi) => `• ${mi.title} (${mi.license}) — ${mi.formatsText}`),
        ].join('\n')
      : '';

  const text = [
    `MIRAY STORE — ${id}`,
    heading,
    ...copy,
    passcode,
    availableSectionTitle && availableSectionTitle.toUpperCase(),
    ...textRows,
    manualText,
    total && `${amountLabel} — ${total}`,
    button && `${button.label}\n${button.url}`,
    secondaryRecovery?.note,
    secondaryRecovery?.url && `${secondaryRecovery.prefix} ${secondaryRecovery.label}: ${secondaryRecovery.url}`,
    !secondaryRecovery && footer,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { subject: ['MIRAY', clean(id), clean(subjectHeading || heading)].join(' · '), html, text };
}

function getManualItems(order, en) {
  return (order.items || [])
    .filter((it) => (it.deliveryPlan?.manualFiles || []).length > 0)
    .map((it) => {
      const fmts = (it.deliveryPlan?.manualFiles || []).map((f) =>
        f === 'wav'
          ? en ? 'master WAV' : 'мастер WAV'
          : f === 'stems'
          ? en ? 'stems ZIP' : 'архив дорожек ZIP'
          : String(f).toUpperCase()
      );
      return {
        title: it.beatTitle,
        license: it.licenseName,
        formatsText: fmts.join(en ? ' & ' : ' и '),
      };
    });
}

function describeManualFormats(order, en) {
  const manualItems = getManualItems(order, en);
  if (manualItems.length === 0) return '';
  const parts = manualItems.map((it) => `${it.title} (${it.formatsText})`);
  return en
    ? `The producer will send separately to ${order.email}: ${parts.join('; ')}.`
    : `Продюсер отдельно отправит на ${order.email}: ${parts.join('; ')}.`;
}

// Never put an external payment URL in mail. A later notice can go through
// /my-orders without replacing the original guest token or storing it in plaintext.
export function makeOrderMail(order, kind, { orderUrl = '', historyUrl = '', downloads = [] } = {}) {
  const en = order.locale === 'en';
  const t = (ru, enStr) => (en ? enStr : ru);
  const total = formatMoneyCents(order.totalCents, order.currency);
  const manualItems = getManualItems(order, en);
  const manualNote = describeManualFormats(order, en);
  const hasManual = manualItems.length > 0;
  const items = (order.items || []).map((item) => ({ title: item.beatTitle, detail: item.licenseName }));
  const common = { id: order.orderCode, locale: order.locale, total, rows: items, amountLabel: t('Сумма заказа', 'Order total') };
  const button = orderUrl
    ? { url: orderUrl, label: t('Открыть заказ', 'Open order') }
    : historyUrl
    ? { url: historyUrl, label: t('Мои заказы', 'My orders') }
    : null;
  const back = t(
    'Откройте заказ из первого письма или войдите в «Мои заказы» по коду из почты.',
    'Use the order link in your first email or sign in to My orders with an email code.'
  );

  if (kind === 'delivery') {
    if (order.paymentState !== 'paid' || !downloads.length) {
      throw new Error('Delivery requires a paid order and files.');
    }
    const recoveryUrl = historyUrl || orderUrl || '';
    return mailFrame({
      ...common,
      rows: downloads,
      deliveryLayout: true,
      heading: hasManual
        ? t('MP3 и PDF-лицензия готовы', 'Your MP3 and PDF license are ready')
        : t('Файлы и PDF-лицензия готовы', 'Your files and PDF license are ready'),
      subjectHeading: hasManual
        ? t('MP3 и PDF готовы — доп. файлы отправит продюсер', 'MP3 & PDF ready — extra files sent by producer')
        : t('Файлы и PDF-лицензия готовы', 'Your files and PDF license are ready'),
      preheader: hasManual
        ? t(
            'Оплата подтверждена. MP3 и PDF уже доступны, WAV/дорожки продюсер отправит отдельно.',
            'Payment confirmed. MP3 and PDF are available now; the producer will email WAV/stems separately.'
          )
        : t(
            'Оплата подтверждена. Скачайте чистый MP3 и именную PDF-лицензию.',
            'Payment confirmed. Download your clean MP3 and personal PDF license.'
          ),
      copy: [
        hasManual
          ? t(
              'Мы подтвердили оплату. Чистый MP3 и именная PDF-лицензия уже доступны для скачивания ниже. Дополнительные форматы продюсер отправит на вашу почту отдельно.',
              'Payment confirmed. Your clean MP3 and personal PDF license are ready to download below. The producer will email your extra formats separately.'
            )
          : t(
              'Мы подтвердили оплату. Ваши файлы и именная PDF-лицензия готовы — нажмите на кнопки ниже, чтобы скачать покупку.',
              'Payment confirmed. Your files and personal PDF license are ready — use the buttons below to download your purchase.'
            ),
      ],
      availableSectionTitle: hasManual
        ? t('Уже доступно', 'Available now')
        : t('Файлы к скачиванию', 'Ready to download'),
      manualSection: hasManual
        ? {
            title: t('Продюсер отправит на почту', 'Producer will email separately'),
            lead: t(
              `Дополнительные форматы отправим отдельно на ${order.email}:`,
              `Extra formats will be emailed separately to ${order.email}:`
            ),
            items: manualItems,
          }
        : null,
      amountLabel: t('Оплачено', 'Paid'),
      button: null, // Downloading is the primary action; My orders is secondary recovery below.
      secondaryRecovery: {
        note: t(
          'Ссылки на скачивание действуют 48 часов. Сама лицензия не истекает и остаётся в силе — при необходимости новые ссылки можно получить в любой момент.',
          'Download links remain active for 48 hours. Your license itself does not expire — if a link expires, you can request fresh links anytime.'
        ),
        prefix: t('Восстановить доступ:', 'Restore access:'),
        label: t('Мои заказы', 'My orders'),
        url: recoveryUrl,
      },
    });
  }

  if (kind === 'request_info' || kind === 'reject') {
    const info = kind === 'request_info';
    const heading = info ? t('Нужно уточнение', 'We need more information') : t('Заказ отклонён', 'Order declined');
    return mailFrame({
      ...common,
      heading,
      preheader: heading,
      button,
      copy: [clean(info ? order.infoRequestMessage : order.rejectReason), back],
      footer: t(
        'Если у вас есть вопросы, обратитесь в поддержку на странице заказа.',
        'For help, contact support on the order page.'
      ),
    });
  }

  if (kind === 'order_created' && order.paymentState === 'awaiting_link') {
    return mailFrame({
      ...common,
      heading: t('Запрос принят', 'Request received'),
      button,
      preheader: t('Сообщим, когда появится ссылка на оплату.', 'We’ll email you when your payment link is ready.'),
      copy: [
        t(
          'Мы получили ваш заказ. Когда реквизиты появятся на странице заказа, пришлём письмо.',
          'We received your order. We’ll email you when payment details are available on the order page.'
        ),
      ],
      footer: t('Сохраните это письмо для доступа к заказу.', 'Keep this email to access your order.'),
    });
  }

  if (kind === 'link_assigned') {
    return mailFrame({
      ...common,
      heading: t('Реквизиты для оплаты готовы', 'Payment details are ready'),
      button,
      preheader: t('Проверьте реквизиты на странице заказа.', 'Check the details on your order page.'),
      copy: [
        t('Актуальные реквизиты уже на странице заказа.', 'Your order page now shows the latest payment details.'),
        back,
      ],
      footer: t('Если вы уже перевели деньги, не платите повторно.', 'If you have already paid, do not pay again.'),
    });
  }

  if (kind !== 'order_created' || order.paymentState !== 'awaiting_payment' || !orderUrl) {
    throw new Error('Unsupported order email state.');
  }

  const provider = order.paymentMethod === 'paypal' ? 'PayPal' : 'Stripe';
  const manual = order.paymentLinkSnapshot?.amountMode === 'manual';
  return mailFrame({
    ...common,
    heading: t('Заказ готов к оплате', 'Your order is ready for payment'),
    preheader: t(`${total} · Реквизиты уже на странице заказа.`, `${total} · Payment details are on the order page.`),
    amountLabel: t('К оплате', 'Amount due'),
    button,
    copy: [
      manual
        ? t(
            `Откройте заказ, скопируйте сумму и введите её на странице ${provider}.`,
            `Open your order, copy the amount and enter it on ${provider}.`
          )
        : t(
            `Откройте заказ и проверьте сумму на странице ${provider} перед оплатой.`,
            `Open your order and check the amount on ${provider} before paying.`
          ),
      t(
        'После перевода вернитесь в заказ и нажмите «Я оплатил».',
        'After payment, return to your order and select “I Paid”.'
      ),
    ],
    footer: hasManual
      ? t(
          `После подтверждения оплаты здесь откроются MP3 и PDF-лицензия. ${manualNote} Сохраните это письмо.`,
          `Once payment is confirmed, your MP3 and PDF license unlock on the order page. ${manualNote} Keep this email for access.`
        )
      : t(
          'Файлы и PDF-лицензия откроются после подтверждения оплаты владельцем. Сохраните это письмо.',
          'Your files and PDF license unlock after the store owner confirms payment. Keep this email for access.'
        ),
  });
}

export function makeHistoryMail({ locale, code, historyUrl, links }) {
  const en = locale === 'en';
  const heading = code ? (en ? 'Your sign-in code' : 'Код доступа') : en ? 'Your orders' : 'Ваши заказы';
  return mailFrame({
    locale,
    id: en ? 'ACCESS' : 'ДОСТУП',
    heading,
    preheader: heading,
    passcode: code,
    copy: [
      code
        ? en
          ? 'Use this code once within 10 minutes.'
          : 'Код действует 10 минут. Используйте его один раз.'
        : en
        ? 'Use the links below to open your orders.'
        : 'Откройте заказы по обновлённым ссылкам.',
    ],
    rows: (links || []).map((entry) => ({
      title: entry.label,
      links: [{ url: entry.url, label: en ? 'Open order' : 'Открыть заказ' }],
    })),
    button: historyUrl ? { url: historyUrl, label: en ? 'My orders' : 'Мои заказы' } : null,
    footer: en ? 'If you did not request access, ignore this email.' : 'Если вы не запрашивали доступ, проигнорируйте это письмо.',
  });
}
