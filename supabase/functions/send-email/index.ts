// send-email — Resend transactional email edge function
// ========================================================
// POST /send-email
// Body: { template: 'order-confirmation' | 'welcome' | 'order-shipped', to: string, data: object }
//
// Called from frontend (authenticated user) or from DB triggers via service role.
// Resend API key is server-side only.

import { Resend } from "https://esm.sh/resend@3.2.0";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
const FROM_EMAIL = Deno.env.get("RESEND_FROM") || "2MC Gastro <noreply@2mcgastro.de>";

const resend = new Resend(RESEND_API_KEY);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

type TemplateName = "order-confirmation" | "welcome" | "order-shipped" | "approval-granted" | "lead-followup" | "quote-ready" | "lead-magnet" | "cold-outreach" | "fix-deployed" | "support-ticket";

interface Payload {
  template: TemplateName;
  to: string;
  data: Record<string, unknown>;
  /** Yanıtla'nın gideceği adres (destek biletinde bileti açan kullanıcı). */
  replyTo?: string;
}

// Destek biletlerinin sabit alıcısı. İstemciden gelen `to` bu şablonda
// YOK SAYILIR — aksi halde function açık röle gibi kullanılabilirdi.
const SUPPORT_INBOX = Deno.env.get("SUPPORT_INBOX") || "info@2mcgastro.de";

// Kullanıcı girdisi HTML gövdeye gömülüyor — kaçırılmazsa e-posta içeriği
// enjekte edilebilir.
const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// Minimal inline HTML templates. React Email + SSR is overkill inside an edge
// function — we keep these as plain HTML strings and let the brand design shine
// through CSS. For richer templates, render React Email on the client and pass
// the HTML in via `data.html`.
function render(template: TemplateName, data: Record<string, unknown>): { subject: string; html: string } {
  const brand = {
    logo: "https://vwuqvweorjbqxcebnaym.supabase.co/storage/v1/object/public/product-3d/logo/WhatsApp_Imagaae_2026-04-06_202604062102.jpeg",
    primary: "#931315",
    surface: "#f7f9fb",
    onSurface: "#191c1e",
    onSurfaceVariant: "#43474c",
  };

  const shell = (body: string, preview = "") => `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"/><title>2MC Gastro</title></head>
<body style="margin:0;padding:0;background:${brand.surface};font-family:Inter,system-ui,sans-serif;color:${brand.onSurface}">
<div style="display:none;max-height:0;overflow:hidden">${preview}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${brand.surface};padding:32px 16px">
<tr><td align="center">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e0e3e5">
    <tr><td style="background:${brand.primary};padding:24px 32px">
      <img src="${brand.logo}" alt="2MC Gastro" height="32" style="display:block;height:32px"/>
    </td></tr>
    <tr><td style="padding:32px">${body}</td></tr>
    <tr><td style="padding:20px 32px;border-top:1px solid #eceef0;font-size:12px;color:${brand.onSurfaceVariant}">
      2MC Gastro · Inhaber: Metehan Çevik · Bergisch Gladbacher Str. 172, 51063 Köln · +49 1515 2271231<br/>
      Bu e-postayı almak istemiyorsanız <a href="https://www.2mcgastro.de/support" style="color:${brand.primary}">listeden çıkmak için bize yazın</a>.
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;

  switch (template) {
    // Destek sayfasındaki bilet formu → info@2mcgastro.de (SUPPORT_INBOX).
    // Çağıran: src/pages/support/SupportPage.tsx
    case "support-ticket": {
      const PRIORITY: Record<string, { label: string; color: string }> = {
        low: { label: "Düşük", color: "#16A34A" },
        medium: { label: "Orta", color: "#F59E0B" },
        high: { label: "Yüksek", color: "#EF4444" },
        critical: { label: "Kritik", color: "#991B1B" },
      };
      const p = PRIORITY[String(data.priority || "medium")] || PRIORITY.medium;
      const subject = esc(data.subject) || "(konu yok)";
      const name = esc(data.reporterName) || "—";
      const email = esc(data.reporterEmail) || "—";
      const company = esc(data.reporterCompany);
      const phone = esc(data.reporterPhone);
      const message = esc(data.message).replace(/\n/g, "<br/>");

      const row = (k: string, v: string) =>
        `<tr><td style="padding:4px 12px 4px 0;font-size:13px;color:${brand.onSurfaceVariant};white-space:nowrap">${k}</td>
             <td style="padding:4px 0;font-size:13px;font-weight:600">${v}</td></tr>`;

      return {
        subject: `[Destek · ${p.label}] ${subject}`,
        html: shell(
          `<div style="margin:0 0 16px">
             <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:800;
                          background:${p.color}1a;color:${p.color};border:1px solid ${p.color}44">${p.label} öncelik</span>
           </div>
           <h1 style="margin:0 0 16px;font-size:21px;line-height:1.35">${subject}</h1>
           <div style="margin:0 0 20px;padding:16px;background:${brand.surface};border-radius:12px;border:1px solid #e0e3e5">
             <div style="font-size:12px;font-weight:700;color:${brand.onSurfaceVariant};text-transform:uppercase;letter-spacing:.4px;margin-bottom:8px">Mesaj</div>
             <div style="font-size:15px;line-height:1.65">${message}</div>
           </div>
           <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px">
             ${row("Gönderen", name)}
             ${row("E-posta", `<a href="mailto:${email}" style="color:${brand.primary}">${email}</a>`)}
             ${phone ? row("Telefon", `<a href="tel:${phone.replace(/[^+\d]/g, "")}" style="color:${brand.primary}">${phone}</a>`) : ""}
             ${company ? row("Firma", company) : ""}
           </table>
           <p style="margin:0;font-size:13px;color:${brand.onSurfaceVariant}">
             Bu e-postayı doğrudan yanıtlayabilirsiniz — yanıt ${email} adresine gider.
           </p>`,
          `${p.label} öncelikli destek bileti: ${subject}`,
        ),
      };
    }

    // Bildirilen bir sorun düzeltilip canlıya alındığında bildirene gider.
    // Çağıran: supabase/functions/fix-agent (action:"deployed").
    // İÇERİK KURALI: commit sha, dosya adı, kişisel veri YAZILMAZ — bu metin
    // doğrudan müşteriye gidiyor.
    case "fix-deployed": {
      const name = String(data.name || "").trim();
      const summary = String(data.summary || "").trim();
      return {
        subject: "Bildirdiğiniz sorun düzeltildi · 2MC Gastro",
        html: shell(
          `<h1 style="margin:0 0 12px;font-size:22px">${name ? `Merhaba ${name},` : "Merhaba,"}</h1>
           <p style="margin:0 0 16px;font-size:15px;line-height:1.6">
             Bize bildirdiğiniz sorun düzeltildi ve değişiklik yayına alındı.
           </p>
           <div style="margin:0 0 20px;padding:16px;background:${brand.surface};border-radius:12px;border:1px solid #e0e3e5">
             <div style="font-size:12px;font-weight:700;color:${brand.onSurfaceVariant};text-transform:uppercase;letter-spacing:.4px;margin-bottom:6px">
               Yapılan düzeltme
             </div>
             <p style="margin:0;font-size:15px;line-height:1.6">${summary}</p>
           </div>
           <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:${brand.onSurfaceVariant}">
             Sorunun devam ettiğini görürseniz lütfen tekrar bildirin — kaydınızı yeniden açarız.
           </p>
           <a href="https://www.2mcgastro.de/degisiklikler"
              style="display:inline-block;background:${brand.primary};color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:700;font-size:14px">
             Tüm düzeltmeleri gör
           </a>`,
          "Bildirdiğiniz sorun düzeltildi.",
        ),
      };
    }

    case "order-confirmation": {
      const orderNumber = String(data.orderNumber || "—");
      const total = String(data.total || "—");
      return {
        subject: `Siparişiniz alındı · ${orderNumber}`,
        html: shell(
          `<h1 style="font-size:22px;font-weight:700;margin:0 0 12px">Siparişiniz alındı</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6">Merhaba, <strong>${orderNumber}</strong> numaralı siparişiniz başarıyla alındı. En kısa sürede işleme alınacak.</p>
          <div style="background:#f2f4f6;border-radius:12px;padding:16px;margin:16px 0">
            <div style="font-size:12px;color:${brand.onSurfaceVariant};text-transform:uppercase;letter-spacing:0.05em">Toplam</div>
            <div style="font-size:24px;font-weight:800;color:${brand.primary}">${total}</div>
          </div>
          <a href="https://www.2mcgastro.de/orders" style="display:inline-block;background:${brand.primary};color:#fff;padding:12px 24px;border-radius:12px;font-weight:700;text-decoration:none">Siparişi görüntüle</a>`,
          `Siparişiniz ${orderNumber} alındı.`,
        ),
      };
    }
    case "order-shipped": {
      const orderNumber = String(data.orderNumber || "—");
      const tracking = String(data.tracking || "");
      return {
        subject: `Siparişiniz yola çıktı · ${orderNumber}`,
        html: shell(
          `<h1 style="font-size:22px;font-weight:700;margin:0 0 12px">Siparişiniz yola çıktı</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6"><strong>${orderNumber}</strong> numaralı siparişiniz kargoya verildi.</p>
          ${tracking ? `<div style="background:#f2f4f6;border-radius:12px;padding:16px;margin:16px 0">
            <div style="font-size:12px;color:${brand.onSurfaceVariant};text-transform:uppercase;letter-spacing:0.05em">Takip numarası</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:16px;font-weight:700">${tracking}</div>
          </div>` : ""}`,
          `Sipariş ${orderNumber} yola çıktı.`,
        ),
      };
    }
    case "welcome": {
      const name = String(data.name || "Merhaba");
      return {
        subject: "2MC Gastro'ya hoş geldiniz",
        html: shell(
          `<h1 style="font-size:22px;font-weight:700;margin:0 0 12px">Hoş geldiniz, ${name}</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6">Hesabınız oluşturuldu. Ekibimiz başvurunuzu inceliyor; onay sonrası e-posta ile bilgilendirileceksiniz.</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6">Bu arada 10.000+ ekipman kataloğumuzu keşfedebilirsiniz.</p>
          <a href="https://www.2mcgastro.de" style="display:inline-block;background:${brand.primary};color:#fff;padding:12px 24px;border-radius:12px;font-weight:700;text-decoration:none">Katalogu keşfet</a>`,
          "2MC Gastro hesabınız oluşturuldu.",
        ),
      };
    }
    case "approval-granted": {
      return {
        subject: "Hesabınız onaylandı",
        html: shell(
          `<h1 style="font-size:22px;font-weight:700;margin:0 0 12px">Hesabınız onaylandı</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6">2MC Gastro B2B hesabınız onaylandı. Artık özel fiyatlara, proje yönetimine ve teklif oluşturmaya erişebilirsiniz.</p>
          <a href="https://www.2mcgastro.de/dashboard" style="display:inline-block;background:${brand.primary};color:#fff;padding:12px 24px;border-radius:12px;font-weight:700;text-decoration:none">Panele git</a>`,
          "B2B hesabınız onaylandı.",
        ),
      };
    }
    case "lead-followup": {
      const source = String(data.source || "form");
      return {
        subject: "2MC Gastro — İlginiz için teşekkürler",
        html: shell(
          `<h1 style="font-size:22px;font-weight:700;margin:0 0 12px">Teşekkürler!</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6">İletişim bilgilerinizi aldık. Satış ekibimizden birisi 24 saat içinde size özel bir teklif hazırlayıp geri dönecek.</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6">Bu arada yapabilecekleriniz:</p>
          <ul style="margin:0 0 16px;padding-left:20px;font-size:15px;line-height:1.8">
            <li><a href="https://www.2mcgastro.de/design" style="color:${brand.primary}">Ücretsiz 3D mutfak tasarlayın</a></li>
            <li><a href="https://www.2mcgastro.de/tools/kitchen-calculator" style="color:${brand.primary}">ROI hesaplayın</a></li>
            <li><a href="https://www.2mcgastro.de/marke/diamond" style="color:${brand.primary}">Diamond kataloğunu inceleyin</a></li>
          </ul>
          <p style="margin:0;font-size:13px;color:${brand.onSurfaceVariant}">Kaynak: ${source}</p>`,
          "İletişim bilgilerinizi aldık; 24 saat içinde dönüş yapacağız.",
        ),
      };
    }
    case "quote-ready": {
      const projectName = String(data.projectName || "Proje");
      const pdfUrl = String(data.pdfUrl || "https://www.2mcgastro.de");
      return {
        subject: `Teklifiniz hazır — ${projectName}`,
        html: shell(
          `<h1 style="font-size:22px;font-weight:700;margin:0 0 12px">Teklifiniz hazır</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6"><strong>${projectName}</strong> için profesyonel teklifiniz PDF olarak hazırlandı.</p>
          <a href="${pdfUrl}" style="display:inline-block;background:${brand.primary};color:#fff;padding:12px 24px;border-radius:12px;font-weight:700;text-decoration:none">Teklifi indir</a>
          <p style="margin:24px 0 0;font-size:14px;color:${brand.onSurfaceVariant}">Teklif 30 gün geçerlidir. Sorularınız için yanıtlayabilirsiniz.</p>`,
          `Teklifiniz hazır — ${projectName}`,
        ),
      };
    }
    case "lead-magnet": {
      const title = String(data.title || "Ücretsiz Rehber");
      const downloadUrl = String(data.downloadUrl || "https://www.2mcgastro.de");
      return {
        subject: `${title} — İndirme bağlantınız`,
        html: shell(
          `<h1 style="font-size:22px;font-weight:700;margin:0 0 12px">${title}</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6">Talep ettiğiniz ücretsiz rehberi aşağıdaki bağlantıdan indirebilirsiniz:</p>
          <a href="${downloadUrl}" style="display:inline-block;background:${brand.primary};color:#fff;padding:12px 24px;border-radius:12px;font-weight:700;text-decoration:none">PDF'i indir</a>
          <p style="margin:24px 0 0;font-size:14px;color:${brand.onSurfaceVariant}">Rehberin içeriği hakkında sorularınız için bu e-postayı yanıtlayabilirsiniz.</p>`,
          `${title} indirme bağlantınız`,
        ),
      };
    }
    case "cold-outreach": {
      // Müşteri Bulma — soğuk satış maili. Konu + gövde frontend'den gelir
      // ({{isim}} gibi placeholder'lar orada değiştirilmiş olur). bodyHtml HTML,
      // yoksa düz metin (satır sonları <br/> olur) kabul edilir.
      const subject = String(data.subject || "2MC Gastro");
      const bodyHtml = data.bodyHtml
        ? String(data.bodyHtml)
        : String(data.body || "").replace(/\n/g, "<br/>");
      return {
        subject,
        html: shell(
          `<div style="font-size:15px;line-height:1.6;color:${brand.onSurface}">${bodyHtml}</div>`,
          subject,
        ),
      };
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!RESEND_API_KEY) return json({ error: "RESEND_API_KEY not configured" }, 500);

  try {
    const body = (await req.json()) as Payload;
    // Destek bileti alıcısını sunucu belirler; diğer şablonlarda `to` zorunlu.
    const isTicket = body.template === "support-ticket";
    if (!body.template || (!body.to && !isTicket)) {
      return json({ error: "template and to are required" }, 400);
    }

    const { subject, html } = render(body.template, body.data || {});

    const { data, error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: isTicket ? SUPPORT_INBOX : body.to,
      subject,
      html,
      ...(body.replyTo ? { reply_to: body.replyTo } : {}),
    });

    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, id: data?.id });
  } catch (err) {
    return json({ error: (err as Error).message }, 500);
  }
});
