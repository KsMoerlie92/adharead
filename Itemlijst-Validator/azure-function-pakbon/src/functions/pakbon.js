// Azure Function (Node 20, programming model v4) — POST /api/pakbon
// Leest een pakbon uit met Azure OpenAI, ingelogd met een managed identity:
// geen API-sleutel in de code, in GitHub of in de browser.
//
// Benodigde app settings (Static Web App → Configuration / Function App):
//   AZURE_OPENAI_ENDPOINT    https://<naam>.openai.azure.com
//   AZURE_OPENAI_DEPLOYMENT  gpt-4o   (vision-model)
//   AZURE_OPENAI_API_VERSION 2024-10-21   (optioneel)
//   AZURE_CLIENT_ID          client-id van de user-assigned managed identity (optioneel)
// Rol op de Azure OpenAI-resource voor die identity: "Cognitive Services OpenAI User".
const { app } = require('@azure/functions');
const { DefaultAzureCredential } = require('@azure/identity');

const credential = new DefaultAzureCredential();
const SCOPE = 'https://cognitiveservices.azure.com/.default';

// Zelfde instructie als in val-pakbon.js (prototype)
const PROMPT = `Je leest een pakbon (packing list / delivery note) van een leverancier van Royal IHC.
Geef ALLEEN JSON terug, exact in dit formaat (onbekend = null, verzin niets):
{"supplier": string|null, "packing_slip_no": string|null, "date": "YYYY-MM-DD"|null, "po_numbers": [string],
 "lines": [{"po": string|null, "po_line": string|null, "po_release": string|null, "supplier_code": string|null,
   "description": string|null, "quantity": number|null, "uom": string|null, "collo": string|null,
   "package_type": string|null, "length_cm": number|null, "width_cm": number|null, "height_cm": number|null,
   "gross_kg": number|null, "net_kg": number|null, "hs_code": string|null, "country_of_origin": string|null,
   "serial_no": string|null, "remark": string|null}]}
Regels:
- Eén object per artikelregel op de pakbon. Geen totaalregels.
- "po" is het IHC-inkoopordernummer (meestal 10 cijfers, begint vaak met 315 of 215).
- "po_line"/"po_release": het regel- en releasenummer van die PO als dat er staat (bv. "Pos. 3" of "3-1").
- Maten altijd in cm, gewichten in kg (reken mm/m/g/t om). Bij maten per collo: zet ze op de eerste regel van dat collo.
- "country_of_origin" als ISO-2-code (NL, DE, CN …). "hs_code" alleen cijfers.
- "collo": het collonummer/colli-id zoals op de pakbon (bv. "1", "1/3", "C-01").`;

app.http('pakbon', {
  methods: ['POST'],
  authLevel: 'anonymous',          // toegang regelt de Static Web App (alleen ingelogde IHC-gebruikers)
  handler: async (req, ctx) => {
    let body;
    try { body = await req.json(); } catch (e) { return { status: 400, body: 'Geen geldige JSON.' }; }
    const images = Array.isArray(body.images) ? body.images.slice(0, 8) : [];
    if (!images.length || images.some(u => typeof u !== 'string' || !u.startsWith('data:image/')))
      return { status: 400, body: 'Stuur 1 tot 8 afbeeldingen als data-URL.' };
    const hint = Array.isArray(body.hint) ? body.hint.filter(x => /^\d{6,12}$/.test(String(x))).slice(0, 30) : [];

    const { token } = await credential.getToken(SCOPE);
    const url = `${process.env.AZURE_OPENAI_ENDPOINT.replace(/\/+$/, '')}/openai/deployments/${encodeURIComponent(process.env.AZURE_OPENAI_DEPLOYMENT)}` +
      `/chat/completions?api-version=${encodeURIComponent(process.env.AZURE_OPENAI_API_VERSION || '2024-10-21')}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: PROMPT },
          { role: 'user', content: [{ type: 'text', text: 'Lees deze pakbon uit.' + (hint.length ? ' Bekende IHC-PO-nummers in de itemlijst: ' + hint.join(', ') + '.' : '') }]
              .concat(images.map(u => ({ type: 'image_url', image_url: { url: u, detail: 'high' } }))) },
        ],
        temperature: 0, max_tokens: 6000, response_format: { type: 'json_object' },
      }),
    });
    if (!res.ok) { ctx.error('Azure OpenAI', res.status, await res.text()); return { status: 502, body: 'Azure OpenAI gaf ' + res.status }; }
    const j = await res.json();
    const txt = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    try { return { status: 200, jsonBody: JSON.parse(txt) }; }
    catch (e) { return { status: 502, body: 'Antwoord was geen geldige JSON.' }; }
  },
});
