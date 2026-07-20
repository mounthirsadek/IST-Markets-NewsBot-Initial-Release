import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  ChevronLeft, Loader2, Instagram, Send, Calendar,
  CheckCircle2, AlertCircle, Globe, Hash, ShieldAlert,
  Link as LinkIcon, Sparkles, RefreshCw
} from 'lucide-react';
import { fetchWithAuth } from '../lib/api';
import { generateSocialCaption, publishToInstagram, SocialPackage } from '../services/geminiService';
import { useBrandStore } from '../context/BrandContext';
import { useLang } from '../context/LanguageContext';

interface CompanySettings {
  enDisclaimer: string;
  arDisclaimer: string;
  websiteUrl: string;
  telegramUrl: string;
  whatsappUrl: string;
  fixedHashtags: string[];
  enInstagramId: string;
  arInstagramId: string;
  metaAccessToken: string;
}

export default function Publish() {
  const { storyId } = useParams();
  const navigate = useNavigate();
  const { activeBrand } = useBrandStore();
  const { t } = useLang();

  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [story, setStory] = useState<any>(null);
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [socialPackage, setSocialPackage] = useState<SocialPackage | null>(null);

  const [targetAccounts, setTargetAccounts] = useState({ en: true, ar: true });
  const [scheduledAt, setScheduledAt] = useState<string>('');
  const [publishStatus, setPublishStatus] = useState<{ [key: string]: { status: 'idle' | 'loading' | 'success' | 'error', error?: string, url?: string } }>({
    en: { status: 'idle' },
    ar: { status: 'idle' }
  });
  const [telegramStatus, setTelegramStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [telegramError, setTelegramError] = useState<string | null>(null);

  useEffect(() => {
    if (storyId) {
      fetchData();
    }
  }, [storyId]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [storyRes, settingsRes] = await Promise.all([
        fetchWithAuth(`/api/stories/${storyId}`),
        fetchWithAuth('/api/settings/company'),
      ]);

      if (storyRes.ok) {
        const storyData = await storyRes.json();
        setStory(storyData);
        // If social package already exists in story, use it
        if (storyData.social_package) {
          setSocialPackage(
            typeof storyData.social_package === 'string'
              ? JSON.parse(storyData.social_package)
              : storyData.social_package
          );
        }
      }

      if (settingsRes.ok) {
        const settingsData = await settingsRes.json();
        setSettings(settingsData);
      }
    } catch (error) {
      console.error('Failed to fetch data', error);
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateCaptions = async () => {
    if (!story) return;
    setGenerating(true);
    try {
      const pkg = await generateSocialCaption(
        story.headline_en || story.headline,
        story.caption_en || story.caption
      );
      setSocialPackage(pkg);
      // Save to story
      await fetchWithAuth(`/api/stories/${storyId}`, {
        method: 'PATCH',
        body: JSON.stringify({ social_package: pkg }),
      });
    } catch (error) {
      console.error('Caption generation failed', error);
    } finally {
      setGenerating(false);
    }
  };

  const formatCaption = (lang: 'en' | 'ar', pkg: SocialPackage, settings: CompanySettings) => {
    const content = pkg[lang];
    const disclaimer = lang === 'en' ? settings.enDisclaimer : settings.arDisclaimer;
    const hashtags = [...content.hashtags, ...(settings.fixedHashtags || [])].map(t => `#${t.replace('#', '')}`).join(' ');

    const links = `
🌐 ${settings.websiteUrl}
📢 ${settings.telegramUrl}
💬 ${settings.whatsappUrl}
    `.trim();

    return `
${content.hook}

${content.summary}

${content.cta}

${hashtags}

${links}

⚠️ ${disclaimer}
    `.trim();
  };

  const handlePublishTelegram = async () => {
    if (!story || !socialPackage) return;
    setTelegramStatus('loading');
    setTelegramError(null);
    try {
      const ar = socialPackage.ar;
      const caption = ar
        ? `${ar.hook}\n\n${ar.summary}\n\n${ar.cta}\n\n${ar.hashtags.map(h => `#${h.replace('#', '')}`).join(' ')}`
        : (socialPackage.en?.hook ?? '');
      const res = await fetchWithAuth('/api/telegram/send', {
        method: 'POST',
        body: JSON.stringify({
          imageUrl: story.image_url,
          caption,
          brandId: story.brand_id ?? activeBrand.id,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Telegram publish failed');
      }
      setTelegramStatus('success');
      await fetchWithAuth(`/api/stories/${storyId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'published', published_at: new Date().toISOString() }),
      });
    } catch (e: any) {
      setTelegramStatus('error');
      setTelegramError(e.message);
    }
  };

  const handlePublish = async () => {
    if (!story || !settings || !socialPackage) return;

    if (scheduledAt) {
      // Handle Scheduling
      setPublishing(true);
      try {
        await fetchWithAuth(`/api/stories/${storyId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'scheduled',
            scheduled_at: new Date(scheduledAt).toISOString(),
            target_accounts: targetAccounts,
            en_caption_final: formatCaption('en', socialPackage, settings),
            ar_caption_final: formatCaption('ar', socialPackage, settings),
          }),
        });
        navigate('/archive');
      } catch (error) {
        console.error('Scheduling failed', error);
      } finally {
        setPublishing(false);
      }
      return;
    }

    // Handle Immediate Publishing
    setPublishing(true);

    const accountsToPublish: Array<'en' | 'ar'> = [];
    if (targetAccounts.en) accountsToPublish.push('en');
    if (targetAccounts.ar) accountsToPublish.push('ar');

    for (const lang of accountsToPublish) {
      setPublishStatus(prev => ({ ...prev, [lang]: { status: 'loading' } }));

      const caption = formatCaption(lang, socialPackage, settings);
      const instagramId = lang === 'en' ? settings.enInstagramId : settings.arInstagramId;
      // Use the single image_url for both language accounts
      const imageUrl = story.image_url;

      try {
        const result = await publishToInstagram(imageUrl, caption, instagramId, settings.metaAccessToken);

        if (result.success) {
          setPublishStatus(prev => ({ ...prev, [lang]: { status: 'success', url: `https://instagram.com/p/${result.postId}` } }));
          // Update story status
          await fetchWithAuth(`/api/stories/${storyId}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'published', published_at: new Date().toISOString() }),
          });
        } else {
          setPublishStatus(prev => ({ ...prev, [lang]: { status: 'error', error: result.error } }));
        }
      } catch (error) {
        setPublishStatus(prev => ({ ...prev, [lang]: { status: 'error', error: String(error) } }));
      }
    }

    setPublishing(false);
  };

  if (loading) {
    return (
      <div className="h-screen flex items-center justify-center">
        <Loader2 className="animate-spin text-[#f27d26]" size={32} />
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-8">
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-4">
          <button onClick={() => navigate(-1)} className="p-2 hover:bg-white/5 rounded-lg transition-colors shrink-0">
            <ChevronLeft size={24} />
          </button>
          <div>
            <h2 className="text-2xl md:text-4xl font-bold tracking-tighter">{t('Final Review & Publish')}</h2>
            <p className="text-white/40 uppercase tracking-widest text-xs mt-1">{t('Social Packaging & Distribution')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 md:gap-3">
          <div className="flex items-center gap-2 bg-white/5 rounded-lg px-3 py-2 border border-white/10">
            <Calendar size={18} className="text-white/40" />
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="bg-transparent text-xs font-bold focus:outline-none"
            />
          </div>
          <button
            onClick={handlePublish}
            disabled={publishing || !socialPackage}
            className="btn-primary flex items-center gap-2 disabled:opacity-50"
          >
            {publishing ? <Loader2 className="animate-spin" size={18} /> : (scheduledAt ? <Calendar size={18} /> : <Send size={18} />)}
            {scheduledAt ? t('Schedule Later') : t('Publish Now')}
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: Social Previews (8 cols) */}
        <div className="lg:col-span-8 space-y-8">
          {!socialPackage && !generating && (
            <div className="glass p-12 rounded-2xl text-center border-dashed border-white/10">
              <Sparkles className="mx-auto mb-4 text-white/20" size={48} />
              <p className="text-white/40 uppercase tracking-widest text-sm mb-6">{t('Social captions not generated')}</p>
              <button
                onClick={handleGenerateCaptions}
                className="btn-primary inline-flex items-center gap-2"
              >
                <RefreshCw size={18} />
                {t('Generate Social Package')}
              </button>
            </div>
          )}

          {generating && (
            <div className="glass p-12 rounded-2xl text-center">
              <Loader2 className="mx-auto mb-4 animate-spin text-[#f27d26]" size={48} />
              <p className="text-white/40 uppercase tracking-widest text-sm">{t('Crafting social captions...')}</p>
            </div>
          )}

          {socialPackage && settings && (
            <div className="space-y-8">
              {/* English Preview */}
              <div className="glass p-8 rounded-2xl border-white/5 space-y-6">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Instagram size={18} className="text-[#f27d26]" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-white/40">{t('English Instagram Post')}</span>
                  </div>
                  <div className="flex items-center gap-4">
                    {publishStatus.en.status === 'success' && (
                      <span className="text-[10px] text-green-400 font-bold flex items-center gap-1">
                        <CheckCircle2 size={12} /> Published
                      </span>
                    )}
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={targetAccounts.en}
                        onChange={(e) => setTargetAccounts({ ...targetAccounts, en: e.target.checked })}
                        className="rounded border-white/10 bg-white/5 text-[#f27d26] focus:ring-[#f27d26]"
                      />
                      <span className="text-[10px] font-bold uppercase tracking-widest text-white/40">Target</span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="aspect-square rounded-xl overflow-hidden border border-white/5">
                    {story?.image_url ? (
                      <img src={story.image_url} className="w-full h-full object-cover" alt="Visual" />
                    ) : (
                      <div className="w-full h-full bg-white/5 flex items-center justify-center text-white/20 text-xs">No image</div>
                    )}
                  </div>
                  <div className="space-y-4">
                    <div className="bg-white/5 rounded-xl p-4 text-xs font-mono whitespace-pre-wrap leading-relaxed max-h-[300px] overflow-y-auto">
                      {formatCaption('en', socialPackage, settings)}
                    </div>
                    <div className="flex gap-2">
                      <button onClick={handleGenerateCaptions} className="text-[10px] uppercase font-bold text-white/40 hover:text-white flex items-center gap-1">
                        <RefreshCw size={12} /> Regenerate
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Arabic Preview */}
              <div className="glass p-8 rounded-2xl border-white/5 space-y-6">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Instagram size={18} className="text-[#f27d26]" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-white/40">{t('Arabic Instagram Post')}</span>
                  </div>
                  <div className="flex items-center gap-4">
                    {publishStatus.ar.status === 'success' && (
                      <span className="text-[10px] text-green-400 font-bold flex items-center gap-1">
                        <CheckCircle2 size={12} /> Published
                      </span>
                    )}
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={targetAccounts.ar}
                        onChange={(e) => setTargetAccounts({ ...targetAccounts, ar: e.target.checked })}
                        className="rounded border-white/10 bg-white/5 text-[#f27d26] focus:ring-[#f27d26]"
                      />
                      <span className="text-[10px] font-bold uppercase tracking-widest text-white/40">Target</span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="aspect-square rounded-xl overflow-hidden border border-white/5">
                    {story?.image_url ? (
                      <img src={story.image_url} className="w-full h-full object-cover" alt="Visual AR" />
                    ) : (
                      <div className="w-full h-full bg-white/5 flex items-center justify-center text-white/20 text-xs">No image</div>
                    )}
                  </div>
                  <div className="space-y-4">
                    <div className="bg-white/5 rounded-xl p-4 text-xs font-mono whitespace-pre-wrap leading-relaxed max-h-[300px] overflow-y-auto text-right font-arabic" dir="rtl">
                      {formatCaption('ar', socialPackage, settings)}
                    </div>
                    <div className="flex gap-2 justify-end">
                      <button onClick={handleGenerateCaptions} className="text-[10px] uppercase font-bold text-white/40 hover:text-white flex items-center gap-1">
                        <RefreshCw size={12} /> Regenerate
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── Telegram Publishing (Marsad Al Souq) ─────────────────────── */}
          {activeBrand.telegramEnabled && socialPackage && (
            <div className="glass p-8 rounded-2xl border border-blue-500/20 space-y-6">
              <div className="flex items-center gap-3">
                <Send size={18} className="text-blue-400" />
                <h3 className="font-bold uppercase tracking-widest text-sm text-blue-300">Telegram Channel</h3>
                <span className="text-[9px] px-2 py-0.5 bg-blue-500/15 border border-blue-500/30 rounded text-blue-400 font-bold uppercase">
                  {activeBrand.nameAr ?? activeBrand.name}
                </span>
              </div>

              <div className="text-[10px] text-white/40 leading-relaxed">
                Send the Arabic social caption + story image directly to the Telegram channel.
              </div>

              {story?.image_url && (
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-lg overflow-hidden border border-white/10 shrink-0">
                    <img src={story.image_url} className="w-full h-full object-cover" alt="Story" />
                  </div>
                  <div className="text-xs text-white/50 font-mono line-clamp-3" dir="rtl">
                    {socialPackage.ar?.hook}
                  </div>
                </div>
              )}

              {telegramStatus === 'success' && (
                <div className="flex items-center gap-2 text-green-400 text-sm font-bold">
                  <CheckCircle2 size={16} /> Sent to Telegram successfully!
                </div>
              )}
              {telegramStatus === 'error' && telegramError && (
                <div className="p-3 bg-red-400/10 border border-red-400/20 rounded-lg text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle size={14} /> {telegramError}
                </div>
              )}

              {telegramStatus !== 'success' && (
                <button
                  onClick={handlePublishTelegram}
                  disabled={telegramStatus === 'loading' || !story?.image_url}
                  className="flex items-center gap-2 px-6 py-3 rounded-xl bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-blue-300 font-bold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {telegramStatus === 'loading'
                    ? <><Loader2 className="animate-spin" size={16} /> Sending...</>
                    : <><Send size={16} /> Send to Telegram</>
                  }
                </button>
              )}

              {!story?.image_url && (
                <p className="text-[10px] text-amber-400/70 flex items-center gap-1">
                  <AlertCircle size={11} /> Image must be uploaded (not a data URI) before Telegram publishing.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Right: Status & Info (4 cols) */}
        <div className="lg:col-span-4 space-y-6">
          <section className="glass p-6 rounded-2xl border-white/5 space-y-6">
            <h3 className="text-sm font-bold uppercase tracking-widest text-white/40">{t('Publishing Status')}</h3>

            <div className="space-y-4">
              {/* EN Status */}
              <div className="flex items-center justify-between p-3 bg-white/5 rounded-lg">
                <div className="flex items-center gap-3">
                  <div className={`w-2 h-2 rounded-full ${publishStatus.en.status === 'success' ? 'bg-green-400' : publishStatus.en.status === 'error' ? 'bg-red-400' : 'bg-white/20'}`} />
                  <span className="text-xs font-bold">{t('English Account')}</span>
                </div>
                {publishStatus.en.status === 'loading' && <Loader2 className="animate-spin text-white/40" size={14} />}
                {publishStatus.en.status === 'success' && <CheckCircle2 className="text-green-400" size={14} />}
                {publishStatus.en.status === 'error' && <AlertCircle className="text-red-400" size={14} />}
              </div>

              {/* AR Status */}
              <div className="flex items-center justify-between p-3 bg-white/5 rounded-lg">
                <div className="flex items-center gap-3">
                  <div className={`w-2 h-2 rounded-full ${publishStatus.ar.status === 'success' ? 'bg-green-400' : publishStatus.ar.status === 'error' ? 'bg-red-400' : 'bg-white/20'}`} />
                  <span className="text-xs font-bold">{t('Arabic Account')}</span>
                </div>
                {publishStatus.ar.status === 'loading' && <Loader2 className="animate-spin text-white/40" size={14} />}
                {publishStatus.ar.status === 'success' && <CheckCircle2 className="text-green-400" size={14} />}
                {publishStatus.ar.status === 'error' && <AlertCircle className="text-red-400" size={14} />}
              </div>
            </div>

            {(publishStatus.en.error || publishStatus.ar.error) && (
              <div className="p-4 bg-red-400/10 border border-red-400/20 rounded-lg space-y-2">
                <div className="flex items-center gap-2 text-red-400 text-[10px] font-bold uppercase">
                  <AlertCircle size={14} /> Publishing Error
                </div>
                <p className="text-[10px] text-red-400/80 leading-relaxed">
                  {publishStatus.en.error || publishStatus.ar.error}
                </p>
                <button onClick={handlePublish} className="text-[10px] font-bold underline text-red-400">Retry Publishing</button>
              </div>
            )}
          </section>

          <section className="glass p-6 rounded-2xl border-white/5 space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-widest text-white/40">{t('Distribution Checklist')}</h3>
            <ul className="space-y-3">
              {[
                "Branded visuals generated",
                "Captions localized (EN/AR)",
                "Risk disclaimers included",
                "Company links appended",
                "Hashtag strategy applied"
              ].map((item, idx) => (
                <li key={idx} className="flex items-center gap-3 text-[10px] text-white/60">
                  <CheckCircle2 size={14} className="text-green-400" />
                  {item}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
