// Cloudflare Worker — Proxy Airtable sécurisé + API leads + Facebook webhooks
// Secrets requis (Settings → Variables → Add variable → Encrypt) :
//   AT_TOKEN              = Personal Access Token Airtable
//   RESEND_KEY            = Clé API Resend (notifications email)
//   FB_VERIFY_TOKEN       = Token de vérification Facebook (ex: solaire66_verify_2026)
//   FB_PAGE_ACCESS_TOKEN  = Token d'accès page Facebook (Messenger auto-reply)

const AT_BASE        = 'appctTHuijKSMlrFa';
const AT_TABLE       = 'tblixOyNEDUwrHR5h';   // Partenaires
const AT_LEADS_TABLE = 'tblequMkvnroaMzmK';    // Leads
const ALLOWED_ORIGIN = 'https://solaire-66.fr';
const NOTIFY_EMAIL   = 'contact.energiesolaire66@gmail.com';

const MESSENGER_AUTO_REPLY =
  'Bonjour 👋 Merci pour votre message !\n' +
  'Nous sommes l\'équipe Solaire 66 — installateurs solaires dans les Pyrénées-Orientales.\n' +
  'Pour votre devis gratuit, appelez le 07 75 76 92 32 (lun–ven 8h–18h) ou répondez ici.\n' +
  'Nous vous rappellerons sous 24h. ☀';

const CORS = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}

function airtableHeaders(env) {
  return {
    'Authorization': `Bearer ${env.AT_TOKEN}`,
    'Content-Type': 'application/json',
  };
}

// ── Route : créer un lead depuis le formulaire site ───────────────────────────
async function handleLead(req, env) {
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: 'JSON invalide' }, 400); }

  const { nom, email, telephone, ville, codePostal, typeProjet, message } = body;
  if (!nom || !telephone) return json({ ok: false, error: 'Nom et téléphone requis' }, 400);

  const now = new Date().toISOString();
  const fields = {
    fldpzIsk9u09GI8Hm: nom,
    fldVwt1hahFsWYkH6: email || '',
    fldS2lwfccNbuWd0w: telephone,
    flde5T7kSSnL8vQbB: ville || '',
    fldlobw6hSCm1jHOf: codePostal || '',
    fld34ATZG54PuhtDq: typeProjet || 'Résidentiel',
    fldbYaPi2l9rZ1j3O: 'Nouveau',
    fldMjzysCIwRRaCpn: now,
    flduNTyGTPWx7SdWL: message || '',
  };

  const atRes = await fetch(`https://api.airtable.com/v0/${AT_BASE}/${AT_LEADS_TABLE}`, {
    method: 'POST',
    headers: airtableHeaders(env),
    body: JSON.stringify({ fields, typecast: true }),
  });
  if (!atRes.ok) {
    console.error('Airtable error:', await atRes.text());
    return json({ ok: false, error: 'Erreur sauvegarde' }, 500);
  }

  if (env.RESEND_KEY) {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${env.RESEND_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Solaire 66 <noreply@solaire-66.fr>',
        to: [NOTIFY_EMAIL],
        subject: `🌞 Nouveau lead : ${nom} — ${typeProjet || 'Résidentiel'} — ${ville || 'NC'}`,
        html: `<h2>Nouveau lead reçu</h2><table><tbody>
<tr><td><b>Nom</b></td><td>${nom}</td></tr>
<tr><td><b>Téléphone</b></td><td>${telephone}</td></tr>
<tr><td><b>Email</b></td><td>${email || '—'}</td></tr>
<tr><td><b>Ville</b></td><td>${ville || '—'} ${codePostal || ''}</td></tr>
<tr><td><b>Type projet</b></td><td>${typeProjet || 'Résidentiel'}</td></tr>
<tr><td><b>Message</b></td><td>${message || '—'}</td></tr>
</tbody></table><p><a href="https://airtable.com/appctTHuijKSMlrFa">Voir dans Airtable →</a></p>`,
      }),
    });
  }

  return json({ ok: true });
}

// ── Route : vérification webhook Facebook (Lead Ads + Messenger — partagée) ───
function handleFbWebhookVerify(req, env) {
  const url       = new URL(req.url);
  const mode      = url.searchParams.get('hub.mode');
  const token     = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  if (mode === 'subscribe' && token === (env.FB_VERIFY_TOKEN || 'solaire66_verify')) {
    return new Response(challenge, { status: 200 });
  }
  return new Response('Forbidden', { status: 403 });
}

// ── Route : réception leads Facebook Lead Ads ─────────────────────────────────
async function handleFbLeadPost(req, env) {
  let body;
  try { body = await req.json(); } catch { return json({ ok: true }); }

  for (const entry of (body.entry || [])) {
    for (const change of (entry.changes || [])) {
      if (change.field !== 'leadgen') continue;
      const leadId = change.value?.leadgen_id;
      if (!leadId || !env.FB_PAGE_ACCESS_TOKEN) continue;

      const fbRes = await fetch(
        `https://graph.facebook.com/v19.0/${leadId}?access_token=${env.FB_PAGE_ACCESS_TOKEN}`
      );
      if (!fbRes.ok) continue;
      const lead = await fbRes.json();

      const data = {};
      for (const f of (lead.field_data || [])) data[f.name] = f.values?.[0] || '';

      const nom = `${data.first_name || ''} ${data.last_name || ''}`.trim() || data.full_name || 'FB Lead';
      const now = new Date().toISOString();

      await fetch(`https://api.airtable.com/v0/${AT_BASE}/${AT_LEADS_TABLE}`, {
        method: 'POST',
        headers: airtableHeaders(env),
        body: JSON.stringify({
          fields: {
            fldpzIsk9u09GI8Hm: nom,
            fldVwt1hahFsWYkH6: data.email || '',
            fldS2lwfccNbuWd0w: data.phone_number || '',
            flde5T7kSSnL8vQbB: data.city || '',
            fld34ATZG54PuhtDq: data.project_type || 'Résidentiel',
            fldbYaPi2l9rZ1j3O: 'Nouveau',
            fldMjzysCIwRRaCpn: now,
            flduNTyGTPWx7SdWL: `Source: Facebook Lead Ads\nForm ID: ${lead.form_id || ''}\nLeadgen ID: ${leadId}`,
          },
          typecast: true,
        }),
      });

      if (env.RESEND_KEY) {
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${env.RESEND_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: 'Solaire 66 <noreply@solaire-66.fr>',
            to: [NOTIFY_EMAIL],
            subject: `📱 Lead Facebook : ${nom}`,
            html: `<h2>Lead Facebook Lead Ads</h2><pre>${JSON.stringify(data, null, 2)}</pre>`,
          }),
        });
      }
    }
  }
  return json({ ok: true });
}

// ── Route : réception messages Messenger — auto-reply ─────────────────────────
async function handleMessengerPost(req, env) {
  let body;
  try { body = await req.json(); } catch { return json({ ok: true }); }
  if (body.object !== 'page') return json({ ok: true });

  for (const entry of (body.entry || [])) {
    for (const event of (entry.messaging || [])) {
      if (!event.message || event.message.is_echo) continue;
      const senderId = event.sender?.id;
      if (!senderId || !env.FB_PAGE_ACCESS_TOKEN) continue;

      await fetch('https://graph.facebook.com/v19.0/me/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: { id: senderId },
          message: { text: MESSENGER_AUTO_REPLY },
          access_token: env.FB_PAGE_ACCESS_TOKEN,
        }),
      });

      const now = new Date().toISOString();
      await fetch(`https://api.airtable.com/v0/${AT_BASE}/${AT_LEADS_TABLE}`, {
        method: 'POST',
        headers: airtableHeaders(env),
        body: JSON.stringify({
          fields: {
            fldpzIsk9u09GI8Hm: `Messenger: ${senderId}`,
            fld34ATZG54PuhtDq: 'Résidentiel',
            fldbYaPi2l9rZ1j3O: 'Nouveau',
            fldMjzysCIwRRaCpn: now,
            flduNTyGTPWx7SdWL: `Source: Facebook Messenger\nSender ID: ${senderId}\nMessage: ${event.message.text || '(media/sticker)'}`,
          },
          typecast: true,
        }),
      });
    }
  }
  return json({ ok: true });
}

// ── Route : créer un enregistrement partenaire ────────────────────────────────
async function handlePartner(req, env) {
  const { fields } = await req.json();
  const res = await fetch(
    `https://api.airtable.com/v0/${AT_BASE}/${AT_TABLE}`,
    { method: 'POST', headers: airtableHeaders(env), body: JSON.stringify({ fields }) }
  );
  if (!res.ok) return json({ ok: false, error: await res.text() }, 500);
  return json({ ok: true });
}

// ── Route : vérifier un token et retourner le statut ─────────────────────────
async function handleCheckToken(req, env) {
  const { token } = await req.json();
  if (!token) return json({ statut: null, recordId: null });

  const formula = encodeURIComponent(`{Token}="${token}"`);
  const res = await fetch(
    `https://api.airtable.com/v0/${AT_BASE}/${AT_TABLE}?filterByFormula=${formula}&maxRecords=1`,
    { headers: { 'Authorization': `Bearer ${env.AT_TOKEN}` } }
  );
  if (!res.ok) return json({ statut: null, recordId: null }, 500);

  const data = await res.json();
  if (!data.records || data.records.length === 0) {
    return json({ statut: null, recordId: null });
  }
  const record = data.records[0];
  return json({
    statut:   record.fields['Statut']  || null,
    prenom:   record.fields['Prénom']  || '',
    nom:      record.fields['Nom']     || '',
    recordId: record.id,
  });
}

// ── Route : soumettre le questionnaire légal (PATCH) ─────────────────────────
async function handleSubmit(req, env) {
  const { recordId, fields } = await req.json();
  if (!recordId) return json({ ok: false, error: 'recordId manquant' }, 400);

  const res = await fetch(
    `https://api.airtable.com/v0/${AT_BASE}/${AT_TABLE}/${recordId}`,
    { method: 'PATCH', headers: airtableHeaders(env), body: JSON.stringify({ fields }) }
  );
  if (!res.ok) return json({ ok: false, error: await res.text() }, 500);
  return json({ ok: true });
}

// ── Router ────────────────────────────────────────────────────────────────────
export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    if (req.method === 'GET') {
      if (url.pathname === '/api/fb-lead')   return handleFbWebhookVerify(req, env);
      if (url.pathname === '/api/messenger') return handleFbWebhookVerify(req, env);
      return new Response('Not Found', { status: 404 });
    }

    if (req.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: CORS });
    }

    if (url.pathname === '/api/lead')      return handleLead(req, env);
    if (url.pathname === '/api/fb-lead')   return handleFbLeadPost(req, env);
    if (url.pathname === '/api/messenger') return handleMessengerPost(req, env);
    if (url.pathname === '/partner')       return handlePartner(req, env);
    if (url.pathname === '/check-token')   return handleCheckToken(req, env);
    if (url.pathname === '/submit')        return handleSubmit(req, env);

    return new Response('Not Found', { status: 404, headers: CORS });
  },
};
