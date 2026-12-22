/**
 * Browser-side print helpers for fire safety equipment.
 *
 * - printEquipmentChecklists: fills the A4 checklist form templates with
 *   equipment, area/location and PIC details (one page per item).
 * - printEquipmentTags: fills the ID tag templates (4-up grid on A4) with the
 *   equipment ID and links the QR code to the equipment UUID.
 *
 * Extracted from the masterlist dashboard so every staff page (inspections,
 * reports, improvements, masterlist) prints identical forms and tags.
 */

export interface EquipmentPrintPic {
  name?: string | null;
  phone?: string | null;
  image_profile?: string | null;
  image_contact?: string | null;
}

export interface EquipmentChecklistPrintItem {
  id: string;
  no_id?: string | null;
  type: string;
  area?: string | null;
  location?: string | null;
  pic_1?: EquipmentPrintPic | null;
  pic_2?: EquipmentPrintPic | null;
  pic_1_photo?: string | null;
  pic_2_photo?: string | null;
}

export interface EquipmentTagPrintItem {
  id: string;
  no_id?: string | null;
  type: string;
}

function getFormTemplate(type: string): string {
  switch (type) {
    case 'Fire Alarm': return '/form_checklist/form checklist_fire alarm.html';
    case 'Fire Hydrant': return '/form_checklist/form checklist_fire hydrant.html';
    case 'Fire Extinguisher': return '/form_checklist/form checklist_fire extinguishers.html';
    case 'Emergency Lamp': return '/form_checklist/form checklist_emergency lamp.html';
    default: return '/form_checklist/form checklist_fire alarm.html';
  }
}

function getTagTemplate(type: string): string {
  switch (type) {
    case 'Fire Alarm': return '/id_tag_equipment/template tag_alarm.html';
    case 'Fire Hydrant': return '/id_tag_equipment/template tag_hydrant.html';
    case 'Fire Extinguisher': return '/id_tag_equipment/template tag_apar.html';
    case 'Emergency Lamp': return '/id_tag_equipment/template tag_emergencylamp.html';
    default: return '/id_tag_equipment/template tag_alarm.html';
  }
}

/**
 * Opens a print window with blank inspection checklists for the given items.
 */
export async function printEquipmentChecklists(items: readonly EquipmentChecklistPrintItem[]): Promise<void> {
  if (items.length === 0) return;

  let finalHtml = '';
  let baseHeader = '';
  const baseFooter = `
<script>
  window.addEventListener('load', function() {
    setTimeout(function() { window.print(); }, 500);
  });
</script>
</body></html>`;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const templatePath = getFormTemplate(item.type);

    const res = await fetch(templatePath);
    const html = await res.text();

    if (i === 0) {
      const bodyMatch = html.match(/([\s\S]*?<body[^>]*>)/);
      if (bodyMatch) {
        baseHeader = bodyMatch[1];
      }
    }

    const containerMatch = html.match(/(<div class="a4-container">[\s\S]*?<\/div>)\s*<\/body>/);
    let containerHtml = containerMatch ? containerMatch[1] : html;

    const idValue = item.no_id || '';
    const areaValue = item.area || '';
    const locationValue = item.location || '';

    containerHtml = containerHtml.replace(/: D3-001/, `: ${idValue}`);
    containerHtml = containerHtml.replace(/: B1-001/, `: ${idValue}`);
    containerHtml = containerHtml.replace(/: OFFICE(?=<)/, `: ${areaValue}`);
    containerHtml = containerHtml.replace(/: AREA LUAR/, `: ${areaValue}`);
    containerHtml = containerHtml.replace(/: OFFICE LT 3/, `: ${locationValue}`);
    containerHtml = containerHtml.replace(/: PINTU EMERGENCY LT 3/, `: ${locationValue}`);
    containerHtml = containerHtml.replace(/: GATE LOBBY/, `: ${locationValue}`);

    const pic1Name = item.pic_1?.name || '';
    const pic1Phone = item.pic_1?.phone || '';
    const pic1Photo = item.pic_1?.image_profile || item.pic_1_photo || '';
    const pic1Contact = item.pic_1?.image_contact || '';

    const pic2Name = item.pic_2?.name || '';
    const pic2Phone = item.pic_2?.phone || '';
    const pic2Photo = item.pic_2?.image_profile || item.pic_2_photo || '';
    const pic2Contact = item.pic_2?.image_contact || '';

    containerHtml = containerHtml.replace(/Regiana Respatyansah/, pic1Name || 'PIC 1');
    containerHtml = containerHtml.replace(/Karyono/, pic2Name || 'PIC 2');
    containerHtml = containerHtml.replace(/Regiana(?=<)/, pic1Name || 'PIC 1');

    containerHtml = containerHtml.replace(/082311547440/, pic1Phone || '-');
    containerHtml = containerHtml.replace(/081585137154/, pic2Phone || '-');

    if (pic1Photo) {
      containerHtml = containerHtml.replace(
        /<div class="photo">FOTO PIC<\/div>/,
        `<div class="photo" style="background:white;padding:0;height:auto;border-bottom:1px solid black;"><img src="${pic1Photo}" style="width:100%;height:auto;display:block;" /></div>`
      );
    }
    if (pic2Photo) {
      containerHtml = containerHtml.replace(
        /<div class="photo">FOTO PIC<\/div>/,
        `<div class="photo" style="background:white;padding:0;height:auto;border-bottom:1px solid black;"><img src="${pic2Photo}" style="width:100%;height:auto;display:block;" /></div>`
      );
    }

    if (pic1Contact) {
      containerHtml = containerHtml.replace(
        /<div class="qr-placeholder"><\/div>/,
        `<div class="qr-placeholder" style="background:white;border:none;height:auto;width:100%;max-width:60px;margin:0 auto;"><img src="${pic1Contact}" style="width:100%;height:auto;display:block;" /></div>`
      );
    } else {
      containerHtml = containerHtml.replace(/<div class="qr-placeholder"><\/div>/, '<div class="qr-placeholder" style="background:none;"></div>');
    }

    if (pic2Contact) {
      containerHtml = containerHtml.replace(
        /<div class="qr-placeholder"><\/div>/,
        `<div class="qr-placeholder" style="background:white;border:none;height:auto;width:100%;max-width:60px;margin:0 auto;"><img src="${pic2Contact}" style="width:100%;height:auto;display:block;" /></div>`
      );
    } else {
      containerHtml = containerHtml.replace(/<div class="qr-placeholder"><\/div>/, '<div class="qr-placeholder" style="background:none;"></div>');
    }

    containerHtml = containerHtml.replace(
      /<div class="logo-circle">[\s\S]*?<\/div>/,
      `<div class="logo-circle" style="background:none;"><img src="/logoyj.jpeg" style="width:100%;height:100%;object-fit:contain;border-radius:50%;" /></div>`
    );

    // ── Equipment QR Tag Replacement for Print Checklist ──
    const qrTarget = item.id || item.no_id || '';
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=${encodeURIComponent(qrTarget)}`;
    containerHtml = containerHtml.replace(
      /https:\/\/api\.qrserver\.com\/v1\/create-qr-code\/[^\s"']*/g,
      qrUrl
    );

    if (i < items.length - 1) {
      containerHtml = `<div style="page-break-after: always; break-after: page;">${containerHtml}</div>`;
    } else {
      containerHtml = `<div>${containerHtml}</div>`;
    }

    finalHtml += containerHtml;
  }

  baseHeader = baseHeader.replace('</head>', `
        <style>
            @media print {
                @page { size: A4 portrait; margin: 0; }
                body { margin: 0; padding: 0; display: block !important; background: white !important; }
                .a4-container { box-shadow: none !important; margin: 0 auto !important; padding: 10mm !important; }
                * {
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                }
            }
        </style>
        </head>`);

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    throw new Error('Popup blocked. Please allow popups for this site.');
  }
  printWindow.document.write(baseHeader + finalHtml + baseFooter);
  printWindow.document.close();
}

/**
 * Opens a print window with the ID tag sheet for the given items.
 */
export async function printEquipmentTags(items: readonly EquipmentTagPrintItem[]): Promise<void> {
  if (items.length === 0) return;

  let finalHtml = '';
  let baseHeader = '';
  const baseFooter = `
<script>
  window.addEventListener('load', function() {
    setTimeout(function() { window.print(); }, 600);
  });
</script>
</body></html>`;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const templatePath = getTagTemplate(item.type);

    const res = await fetch(templatePath);
    const html = await res.text();

    if (i === 0) {
      const bodyMatch = html.match(/([\s\S]*?<body[^>]*>)/);
      if (bodyMatch) {
        baseHeader = bodyMatch[1];
      }
    }

    // Extract the single .safety-tag block (the outer closing </div> sits right before </body>)
    const tagMatch = html.match(/(<div class="safety-tag[\s\S]*?<\/div>)\s*<\/body>/);
    let tagHtml = tagMatch ? tagMatch[1] : html;

    const idValue = item.no_id || '';

    // Replace the tag ID placeholder (e.g. D1-001)
    tagHtml = tagHtml.replace(/<h2 class="tag-id">[^<]*<\/h2>/, `<h2 class="tag-id">${idValue}</h2>`);

    // QR data: encode the equipment's unique database UUID (item.id)
    const qrTarget = item.id || item.no_id || '';
    const qrEncoded = encodeURIComponent(qrTarget);
    tagHtml = tagHtml.replace(/data=[^"']*/, `data=${qrEncoded}`);

    finalHtml += tagHtml;
  }

  baseHeader = baseHeader.replace('</head>', `
        <style>
            @media print {
                @page { size: A4 portrait; margin: 6mm; }
                body {
                    margin: 0;
                    padding: 0;
                    background: white !important;
                    display: block !important;
                    gap: 0;
                    flex-wrap: nowrap;
                }
                .tag-grid {
                    display: grid;
                    grid-template-columns: repeat(4, 37mm);
                    grid-auto-rows: 51.5mm;
                    gap: 2mm;
                    justify-content: center;
                    align-items: start;
                }
                .safety-tag {
                    width: 260px !important;
                    height: 360px !important;
                    margin: 0 !important;
                    border-radius: 2mm !important;
                    box-shadow: none !important;
                    page-break-inside: avoid;
                    break-inside: avoid;
                    transform: scale(0.54);
                    transform-origin: top left;
                }
                * {
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                }
            }
        </style>
        </head>`);

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    throw new Error('Popup blocked. Please allow popups for this site.');
  }
  printWindow.document.write(baseHeader + `<body><div class="tag-grid">` + finalHtml + `</div>` + baseFooter);
  printWindow.document.close();
}
