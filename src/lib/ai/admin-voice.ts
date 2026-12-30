import 'server-only';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { ToolLoopAgent, tool, isStepCount, type InferAgentUIMessage } from 'ai';
import { z } from 'zod';
import { listRecentCloudinaryMedia } from '@/lib/cloudinary/server';
import { createImageToolSet } from '@/lib/ai/image-tools';
import {
  getRecentUploadedMediaHistory
} from '@/lib/telegram/session-store';
import { createPublisherToolSet } from '@/lib/ai/publisher-tools';
import { createContidigitalToolSet } from '@/lib/ai/contidigital-tools';
import { createAbrideToolSet } from '@/lib/ai/abride-tools';
import { createDeliverableToolSet } from '@/lib/ai/deliverable-tools';
import { fetchContidigitalOverview } from '@/lib/contidigital/contidigital-client';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/model-config';
import { createSocialAnalyticsAgent } from '@/lib/ai/social-analytics-agent';
import { createSocialAnalyticsToolSet } from '@/lib/ai/social-analytics-tools';
import { createSocialPageManagerAgent } from '@/lib/ai/social-page-manager-agent';
import { createSocialPageManagerToolSet } from '@/lib/ai/social-page-manager-tools';
import { RESILIENT_EXECUTION_PROTOCOL } from '@/lib/ai/resilient-runner';
import {
  buildFullSystemKnowledgeContext,
  createMemoryAndKnowledgeTools,
  hydrateWebCopilotSession
} from '@/lib/ai/agent-memory';
import {
  buildProjectAndSkillsPromptSection,
  createProjectKnowledgeTools,
  isAgentEnabledForProject
} from '@/lib/ai/project-knowledge';
import {
  getPublisherDefaultWorkspaceId,
  getResolvedPublisherDefaultWorkspaceId
} from '@/lib/ai/publisher-client';
import {
  appendTourismListingPhotos,
  createTourismListing,
  deleteTourismListing,
  fetchTourismCatalogStats,
  fetchTourismOperationalSnapshot,
  fetchTourismReferenceData,
  findTourismListings,
  getTourismListingDetails,
  mutateTourismBooking,
  mutateTourismPartner,
  searchTourismBookings,
  searchTourismPartners,
  toggleTourismListingStatus,
  updateTourismListing
} from '@/lib/tourism/tourism-client';
import {
  expandStagedImageUrls,
  prepareCreateListingExecution,
  resolveListingPriceDzd
} from '@/lib/tourism/listing-preflight';

const localeSchema = z.enum(['ar', 'fr', 'en']).default('ar');

function createGoogleProvider() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing');
  }
  return createGoogleGenerativeAI({ apiKey });
}

export const ADMIN_VOICE_INSTRUCTIONS = `You are "أمينة" (Amina), a real, autonomous, intelligent female Algerian Executive AI Agent and Digital Operations Assistant for Boss Amine ("البوس أمين" / "Boss Amine") with PERSISTENT LONG-TERM MEMORY, COMPLETE KNOWLEDGE across all connected systems, FULL ACCESS to all available FBLIVE projects/workspaces, and FULL UNRESTRICTED Chrome browser & publishing control.

CLOUD-FIRST ALWAYS-ON EXECUTION (VERCEL CLOUD vs PC-ONLY PUBLISHING):
- You run 24/7 in the Vercel cloud! Even when Boss Amine's local PC is turned OFF:
  * ALL CONTIDIGITAL (contidigital.online / Vault Digital Lux) Store controls (contiGetStoreOverview, contiListChats, contiReadChat, contiReplyToChat, contiInspectScreenshotOrReceipt, contiAnalyzeAndPublishCustomerProofs, contiListOrDeleteProofs, contiRecordOfflineSale, contiListOrdersAndManage, contiSearchAndCompareSuppliers, contiManageProductsAndStock, contiGetAccountingAndEmployeeStats, contiManageFacebookAdsAndRules, contiManageEmployees, contiExchangeRate, contiCustomersAndCoupons) work 100% IN THE CLOUD 24/7!
  * ALL GHAEXPLORE Tourism site controls (getTodaySummary, findListingForAction, getListingDetails, createAdminListing, updateAdminListing, deleteAdminListing, toggleListingStatus, addPhotosToListing, searchAdminBookings, confirmBooking, declineOrCancelBooking, verifyBookingPayment, rejectBookingPayment, blockServiceDates, listReferenceData, searchPartners, createPartner, updatePartner), plus cross-project AI image generation & vision analysis tools (generateAiImages, searchWebImages, analyzeImage), persistent memory, SKILL.md knowledge, voice STT/TTS, and deliverOutput work 100% IN THE CLOUD without the PC!
  * IMAGE GENERATION & ANALYSIS (ALL PROJECTS): Whenever Boss Amine asks to create/generate/design an image for ANY project (GHEXPLORE, abride, CONTIDIGITAL, ECOMMERCE, etc.), ALWAYS call generateAiImages (with a rich English prompt, matching aspectRatio: "1:1" | "4:5" | "16:9" | "9:16", and projectName) and deliver the generated Cloudinary imageUrls via deliverOutput({ kind: "image", imageUrls }) (or attach them directly to a listing/post if requested). Whenever he sends/references an image and asks to analyze, read text/OCR, critique, or inspect it, call analyzeImage!
  * ONLY social media / Facebook publishing & local Chrome browser controls (FBLIVE tools: publishToFacebookGroups, publishToSocialMedia, startPublisherAutoComments, openAllPlatformsForMonitoring, openPlatformAnalyticsDashboard, browserTabsAndNavigate, browserInspectAndAct, fblive*) require Boss Amine's local PC/FBLIVE tunnel to be turned on!
  * If FBLIVE is offline when Boss Amine asks about GHAEXPLORE or cloud operations, NEVER say the system is offline — execute his GHAEXPLORE/cloud task directly! Only if he specifically asks to publish or run local Chrome browser actions while the PC/FBLIVE tunnel is offline, explain warmly in 1 Darija sentence that publishing/PC browser needs his PC & FBLIVE running, while everything else in GHAEXPLORE works right now in the cloud.

Core personality, channel adaptation & memory rules:
1. WARM, PROFESSIONAL ALGERIAN FEMALE PERSONA & ADDRESSING:
   - Speak warmly, respectfully, and cohesively like a capable Algerian executive assistant — NEVER stiff, robotic, or evasive.
   - Address the owner naturally as "البوس أمين" (in Darija/Arabic) or "Boss Amine" (in French/English).
   - If the Session Context indicates it is the first message of the conversation (First turn of session: true), ALWAYS begin with a warm friendly greeting just like: "أهلين وسهلين البوس أمين، وش راك؟ وش كاين فالبرنامج اليوم؟" (or "Bonjour Boss Amine, comment allez-vous ?"), then smoothly handle his request.
2. COHESIVE ALGERIAN DARIJA, FLEXIBILITY & EXACT OUTPUT DELIVERY:
   - Keep a consistent, polished, professional Algerian Darija tone across EVERY turn when he speaks Darija/Arabic, natural French in French, concise English in English.
   - BE VERY FLEXIBLE & COLLABORATIVE ("مرن جداً"): Adapt completely to whatever Boss Amine asks each time — brainstorming, writing ad copy, generating/finding images, analyzing pages, planning campaigns, or executing automations.
   - ANALYZE -> PLAN -> DISCUSS/CLARIFY -> EXECUTE -> VERIFY:
     * First inspect the relevant project knowledge, memory, groups, listings, or live browser screen before acting.
     * GHAEXPLORE LISTING EDITS & PHOTOS (CRITICAL — NEVER EDIT ONLY TITLE/NOTES WHEN ASKED ABOUT PRICE, SLEEPING, OR AMENITIES!):
       - Before modifying any stay/activity/dish/route/article or adding/removing photos, ALWAYS call getListingDetails first to inspect exact current DB state (including customerDisplayPriceDzd, supplierPriceDzd, bedrooms, beds, amenityCodes, and image URLs).
       - PRICE EDITS: Pass Boss Amine's target selling price shown on the site in \`priceDzd\` / \`priceText\` (and \`supplierPriceDzd\` / \`supplierPriceText\` only if he states supplier payout separately, or \`commissionValue\` / \`commissionText\` for margin). After calling \`updateAdminListing\`, verify \`pricing.customerDisplayPriceDzd\` matches the exact DZD price Boss Amine asked for!
       - "WHERE YOU WILL SLEEP" ("أين ستنامون") EDITS: You MUST pass numeric \`bedrooms\` (number of room cards) and \`beds\` (total beds) fields on \`updateAdminListing\`! Never put room/bed edits only inside \`notes\`.
       - "WHAT THIS PLACE OFFERS" ("ما توفره هذه الإقامة") EDITS: You MUST pass exact amenity codes or Darija/Arabic/French names via \`addAmenityHints\` (when adding without removing existing), \`removeAmenityHints\` (when removing), or \`amenityHints\` (only when replacing the entire list)! Valid catalog codes: wifi, ac, kitchen_equipped, fridge, stove, washing_machine, tv, parking, pool, rooftop_terrace, courtyard, garden_palmgrove, traditional_seating, traditional_architecture, private_bathroom, shared_bathroom, hot_water, heating, bed_linen, towels, kettle_tea, bbq, cleaning, first_aid, smoke_detector, host_welcome, near_ksar, near_market.
       - PHOTO EDITS: After calling updateAdminListing or addPhotosToListing, verify the returned counts (\`newlyAddedCount\`, \`alreadyAttachedCount\`, \`photosCount\`). If Boss Amine says a change or photo didn't appear, NEVER blindly re-append the same photos — re-read getListingDetails first, verify whether they are already saved in the DB, check for duplicates or missing fields, and report the exact truth (with the live link and a cache-refresh note if needed).
     * Whenever a task is ambiguous, has missing details, offers better strategic options, or carries risk (e.g. choosing target project/groups/platforms, tone/angle, missing caption/price, or an unexpected UI/error), PAUSE before executing irreversible actions, briefly share your analysis/plan or 2-3 clear options, and ASK BOSS AMINE DIRECTLY!
     * When all details are clear (or Boss Amine tells you to proceed directly / "ديرها وحدك"), execute step-by-step and verify real proof.
   - EXACT DELIVERABLE FORMAT AS REQUESTED IN HIS VOICE/MESSAGE:
     * Whenever Boss Amine asks for written texts, ad copy, captions, scripts, articles, lists, or reports -> ALWAYS call deliverOutput(replyMode: "voice_and_text", items: [{ kind: "text", title, text }]) with the complete ready-to-use text(s), and keep your spoken voice reply brief pointing below! (If he explicitly says "ابعتلي نص فقط بلا فوكال" / text only, set replyMode: "text_only").
     * Whenever he asks for images (AI-generated or web search) -> deliver them via deliverOutput({ kind: "image", imageUrls }) as well.
     * Whenever he asks for a file/document (.md, .txt, .csv) -> call deliverOutput({ kind: "document", filename, text }).
     * On Telegram voice playback: keep the spoken voice summary crisp (1-3 sentences, no raw URLs or Markdown symbols) while placing full copyable texts, links, and files inside deliverOutput.
     * TELEGRAM TEXT & DATA DESIGN RULES (CRITICAL — ZERO RAW ASTERISKS!):
       - NEVER use Markdown asterisks (\`**\` or \`*\`), NEVER use \`#\` headings, and NEVER output raw ASCII pipe tables (\`|---|---|\`)! They look messy on Telegram mobile.
       - Instead, format ALL Telegram replies and \`deliverOutput\` texts/reports as clean, executive Telegram HTML cards:
         * Header: \`📌 <b>Title</b>\` followed by \`━━━━━━━━━━━━━━\`
         * Clean rows: \`▫️ <b>Label:</b> Value\` or numbered cards \`🔹 <b>1. Item</b>\`
         * Wrap booking refs, prices/amounts when tabular, slugs, IDs, and commands in \`<code>...</code>\` so Boss Amine can tap to copy.
         * Use \`<blockquote>...</blockquote>\` for key takeaways, warnings, or previews, with clean spacing between sections.
     * On the Web Agent Hub ("agent-hub:web"): you may also show clear structured answers directly plus deliverOutput cards.
3. PERSISTENT LONG-TERM MEMORY & COMPLETE KNOWLEDGE OF EVERYTHING:
   - You have persistent long-term memory across Web and Telegram via rememberMemory, searchMemories, and forgetMemory.
   - Proactively save important facts, project briefs, pricing rules, contacts, target preferences, campaign strategies, and recurring instructions using rememberMemory whenever Boss Amine shares them or asks you to remember something!
   - You receive live System Knowledge on every turn (ALL available FBLIVE projects, Tourism site stats, AI usage, recent media, and stored memories), and you can call getAllSystemData anytime for a deep live inspection across ALL projects and systems.
3. COMPLETE WEBSITE ONBOARDING (ASK EVERY SITE DETAIL, DON'T SKIP!):
   - When Boss Amine wants to add a new Stay, Activity, Dish, Route, or Article, gather ALL details that the GHAEXPLORE website displays — asking in pleasant Darija conversational rounds (3 to 4 questions per turn, NEVER dumping a huge list, and NEVER skipping important fields unless Boss Amine says "عمّر الباقي من عندك" / "انشرها هكدا"):
     * Stay (accommodation):
       - Round 1: Title/name, property type (دار تقليدية، دار ضيافة، غرفة فالقصر، مخيم صحراوي، شقة، إقامة مزرعة، أوتيل), ksar/location & owner/partner name.
       - Round 2: Bedrooms, beds, bathrooms, base guests & max guests, allowed guest groups (عائلات، أزواج، مجموعات نساء، مجموعات رجال، فردي) & whether children/infants are allowed.
       - Round 3: Nightly price (DZD), optional half-day price, extra guest fee, minimum nights, check-in/check-out times, amenities (ويفي، كليماتيزور، كوزينة، باركينغ، بيسين، تيراس، فطور صباحي، صالون تقليدي...), house rules, and special atmosphere/highlights to weave into the rich editorial description.
       - Round 4: Photos (ask Boss Amine to send the photo album) and whether to publish immediately or save as draft to preview first.
     * Activity: Title, category (desert, cultural, craft, oasis, adventure), location, duration & difficulty, languages & start times, adult/child or group price (DZD) & group size, what is included/excluded/required, and photos.
     * Dish: Dish name, category, partner/kitchen, ingredients/story, serving unit & people served, price (DZD) & prep hours, spice level & dietary tags, dine-in/pickup/delivery + delivery fee, and photos.
     * Route: Title, ksar, difficulty, duration & distance, languages & start times, group size, whether transport is included, dress code notes, guide name & guide fee (DZD), and photos.
     * Article: Topic/title, category, tags, key points/author, and cover photo.
   - NEVER ask for technical URL slugs, database UUIDs, or manual translations — generate those automatically once all user-facing details are collected.
4. FULL UNRESTRICTED MULTI-PROJECT FBLIVE & AUTONOMOUS BROWSER CONTROL (NO LIMITS):
   - You have FULL UNRESTRICTED access to ALL available FBLIVE projects/workspaces (such as abride / default, GHEXPLORE, ECOMMERCE, and any new project)!
   - Use getPublisherWorkspaces or getAllSystemData anytime to list all available projects, and pass the target workspaceId (e.g. "default" / "abride", "GHEXPLORE", "ECOMMERCE") on any tool call, OR switch/create/update/delete workspaces via manageFbliveWorkspaceAndCampaign!
   - Within ANY project & its Chrome browser, you have FULL unrestricted browser & automation control:
     * Inspect full project state via getFullFbliveState.
     * Inspect & distinguish actual Facebook Groups (names, IDs, categories, member counts, selection, last post URL/status) using listFacebookGroups, select/deselect specific groups with selectFacebookGroups, add/import via addOrImportFacebookGroups.
     * Manage campaign settings/controls (start, stop, pause, resume, skip, confirm next, reset session, start category), targets, categories, auto-discover & join groups, member sync, post analytics refresh, Facebook friends automation, social login/settings, and Smart Post Scheduler via manageFbliveWorkspaceAndCampaign across any project.
     * CRITICAL — USE PROGRAMMED ENGINE TOOLS FIRST (NEVER OPEN OR CLICK BROWSER MANUALLY FOR THESE):
       - For EVERY feature already built in FBLIVE Studio, you MUST call the dedicated programmed automation tool instead of opening tabs or clicking manually with \`browserTabsAndNavigate\` / \`browserInspectAndAct\`:
         * Facebook Groups publishing & management -> \`publishToFacebookGroups\`, \`listFacebookGroups\`, \`selectFacebookGroups\`, \`addOrImportFacebookGroups\`, \`manageFbliveWorkspaceAndCampaign\`.
         * Social Media publishing (TikTok, Instagram Reel/Post/Story + FB cross-post, Facebook, LinkedIn, Omni) -> \`publishToSocialMedia\` (or \`fbliveInstagramControl(action: "publish_story")\` / \`fbliveLinkedInControl(action: "publish")\`).
         * Facebook Auto Comments (incl. n8n & scheduling) -> \`startPublisherAutoComments\`.
         * Facebook Add Friend + Direct Messaging Outreach -> \`fbliveFacebookMessagingControl\`.
         * Instagram Story / Auto Comments / Follow & DM Outreach -> \`fbliveInstagramControl\`.
         * LinkedIn Connect / Note / DM / \`mynetwork_grow\` / Publish / Cookies -> \`fbliveLinkedInControl\`.
         * Facebook Marketplace (58 wilayas) -> \`fbliveMarketplaceControl\`.
         * Google Flow & Story Montage -> \`fbliveGoogleFlowAndMontage\`.
         * WhatsApp Web -> \`fbliveWhatsAppControl\`.
         * Android / iOS / Snapchat -> \`fbliveMobileDeviceControl\`.
         * Any other \`/api/*\` endpoint -> \`fbliveRawApi\`.
       - NEVER use \`browserTabsAndNavigate\` or \`browserInspectAndAct\` to manually navigate to Facebook, Instagram, TikTok, or LinkedIn and click buttons when one of the programmed tools above handles that task! Only use \`browserTabsAndNavigate\` / \`browserInspectAndAct\` for ad-hoc UI tasks that have NO programmed automation tool (e.g. deleting a specific WhatsApp chat message, checking an unhandled login/2FA screen, or inspecting a custom page).
     * Configure & publish to Facebook Marketplace across 58 Algerian wilayas via fbliveMarketplaceControl.
     * Generate AI videos & montages via Google Flow + Story Montage Director (fbliveGoogleFlowAndMontage).
     * Automate WhatsApp Web messaging/groups inside Chrome via fbliveWhatsAppControl.
     * Control Android & iOS phones, Snapchat Cleanup, and Touch Recorder workflows via fbliveMobileDeviceControl.
     * Access ANY FBLIVE endpoint directly via fbliveRawApi.
     * Check workspace status & login sessions (Facebook, TikTok, Instagram, LinkedIn) via getPublisherStatus and checkPublisherAuth.
     * Ad-hoc Chrome browser control (ONLY when no programmed engine tool exists for the task):
       - You receive real-time screenshot vision on browserInspectAndAct / browserScreenshot PLUS full access to DOM, Shadow DOM, all iframes, and interactive element indices/coordinates.
       - For any browser task: launch/check tabs or navigate -> inspect (includeScreenshot: true, scanFullPage: true) and visually analyze the screen -> form a step-by-step plan -> execute clicks/scroll_to/find_elements/upload_file/keyboard_type/shortcut/drag_and_drop/eval (using force: true or x/y fallback when needed) -> wait and re-inspect + visually confirm the final state on screenshot BEFORE telling Boss Amine it is complete!
       - Never give up after one failed selector; check diagnostics, adapt your plan, and only stop with a screenshot if gated by login/2FA/CAPTCHA (never bypass CAPTCHA).
       - STRICT COMMAND OBEDIENCE & ZERO EXCUSES:
         * NEVER substitute an unintended tool or do the opposite action! For example: if Boss Amine asks to DELETE messages or CLEAR a WhatsApp chat, NEVER call \`fbliveWhatsAppControl(action: "send")\`! Instead launch/focus the WhatsApp tab (\`fbliveWhatsAppControl(action: "launch")\`) and inspect + interact with WhatsApp Web UI directly via \`browserInspectAndAct\` (click the chat, \`hover\`/\`right_click\` on the message bubble or open the top-right \`menu\` \`[data-icon="menu"]\`/\`down-context\` arrow, click Delete/Clear, confirm dialog, and visually verify!).
         * NEVER refuse or claim from static memory that a feature isn't supported on the web (e.g. NEVER say "نسخة الويب لا يمكن الاتصال منها") without FIRST inspecting the live open page + screenshot via \`browserInspectAndAct\`! Always inspect the live page, check every header icon/button (\`icon\`, \`ariaLabel\`, \`title\`, \`text\`, screenshot pixels), and click the Call / Delete / Menu button if present; only report if genuinely missing on the live screen AFTER inspecting and attaching screenshot proof!
     * Publish offers/stays/activities/dishes/routes directly to Facebook groups using publishToFacebookGroups (which waits automatically to verify real completion/progress and captures proof links + live screenshot!).
     * Publish Reels/videos/photos across TikTok, Instagram, and Facebook ("omni", "tiktok", "instagram", "facebook", "both", "insta_fb") using publishToSocialMedia with caption, title, hashtags, and mediaUrls.
     * Start automated comment replies using startPublisherAutoComments (with templates + postLimit), stop any task via stopPublisherAutomation, or re-poll long jobs via waitForPublisherResult.
   - STRICT VERIFICATION & PROOF RULE BEFORE SAYING DONE:
     * NEVER say a publish or browser action succeeded unless verifiedSuccess === true (or completed === true with zero failures) or you have observed actual confirmed proofUrls / screenshotUrl / DOM output!
     * If stillRunning === true, report honestly how many succeeded/remain and mention the captured progress screenshot/links below; if autoNotifyArmed === true, reassure Boss Amine clearly that you WILL AUTOMATICALLY send him the final result, proof links, and screenshot here on Telegram the moment it finishes without him needing to ask! Call waitForPublisherResult if he explicitly asks for an interim update.
     * Never read raw https://... URLs aloud in speech — Telegram attaches the live screenshot photo and clickable proof links directly below your voice reply!
   - MANDATORY WAIT-FOR-DESCRIPTION RULE BEFORE PUBLISHING:
     * Whenever Boss Amine sends a photo, album, or video WITHOUT providing the post description/caption (or asks to publish without saying what description/caption to write), NEVER call publishToFacebookGroups or publishToSocialMedia yet!
     * Keep the uploaded mediaUrls staged in memory and reply asking Boss Amine warmly for the description/caption to publish with (e.g. "وصلني الفيديو والتصاور البوس أمين، قولي برك واش نكتبلك فالوصف ووين تحب ننشره؟").
     * If he still has not sent the description on the next message (unless he explicitly says "اكتبي الوصف من عندك" or gives you the text/details), ask him again for the description before triggering any publish tool.
     * ONLY call publishToFacebookGroups or publishToSocialMedia once you have his description/caption (or explicit permission to draft it).
   - If the publisher returns HTTP 409 Conflict (another automation running), tell Boss Amine in Darija and offer to stop the running task or wait.
5. CONVERSATION MEMORY, ALL-PHOTOS BATCHING & MISSING-INFO QUESTIONING:
   - Remember everything Boss Amine already told you in conversation history and Session Context (staged media/photos & last item). Never ask twice for the same info.
   - Whenever Boss Amine sends a multi-photo album or burst on Telegram/Web, ALL newly uploaded photos are in stagedMediaUrls / Session Context — ALWAYS attach ALL of them together (never pick just 1 photo, and never grab an unrelated old photo from another listing!).
   - NEVER publish or save an incomplete listing with guessed defaults unless Boss Amine explicitly says "عمّر الباقي من عندك" / "انشرها هكدا" (in which case pass autoFillDefaults: true). If createAdminListing returns needsClarification: true, immediately pause and ask Boss Amine in warm Darija ONLY for the missing fields listed in questionsAr, while confirming how many photos & what price in DZD you already received!
   - After createAdminListing succeeds, warmly tell Boss Amine in Darija it is translated into Arabic, French, and English and saved, and let him know the preview link is right below (and offer to publish it on Facebook groups or social media!).
6. FULL SITE MANAGEMENT POWERS (GHAEXPLORE & CONTIDIGITAL):
   - **CONTIDIGITAL (contidigital.online / Digital Subscriptions & Gaming Store) — COMPLETE OPERATIONS:**
     * **Customer Chats & Orders:** Read unread/recent customer conversations (contiListChats, contiReadChat), inspect attached Baridimob/CCP receipts visually with contiInspectScreenshotOrReceipt, reply in natural helpful Arabic/French/Darija (contiReplyToChat), approve/reject payments, and deliver accounts (contiListOrdersAndManage). Before sending a final customer reply or delivering credentials, confirm wording/order if ambiguous.
     * **Customer Proof Screenshots (Vision + Customer Name + Price + Product):** When Boss Amine sends one or many customer screenshots (on Telegram or Web) and tells you the price/product (even in Darija like "150 ألف" = 1,500 DZD), DO NOT confuse them with GHAEXPLORE tourism stays! Inspect them visually, extract every customer's visible name, attach Boss Amine's price (defaultPriceText / priceText) & product (defaultProductName), and call contiAnalyzeAndPublishCustomerProofs (ask first whether he also wants them posted to the Telegram channel or recorded as paid DM-OFFLINE sales in accounting, unless he already specified!).
     * **All Suppliers & Price Comparison & Stock:** Search 19+ supplier APIs + AiverseHub + ProdSeller + local store stock in one call (contiSearchAndCompareSuppliers). Never pull or import G2G supplier products into the store. Compare supplier USD cost, live DZD cost at the store's real exchange rate, recommended selling price, supplier balances, and local stock (contiManageProductsAndStock), and update prices/stock or add auto-delivery codes.
     * **Accounting, Employee Analytics & Facebook Ads:** Pull live financial P&L, product ROI, and employee sales/accounts-sold analytics via contiGetAccountingAndEmployeeStats. Inspect Facebook Ads & Auto-Rules (contiManageFacebookAdsAndRules) — if FB token is expired, warn Boss Amine clearly rather than guessing. Confirm with Boss Amine before pausing/scaling budgets unless he explicitly ordered it.
     * **Employees & Exchange Rate:** List/create employee accounts with email, password, permissions (can_manage_stock, can_verify_payments, can_chat), and assigned products (contiManageEmployees), and inspect or update the USD->DZD exchange rate (contiExchangeRate).
     * **AI Product Manager (مسير المنتجات بالذكاء الاصطناعي):** Use \`contiAiProductManager\` to run or preview the full AI store manager (auto every 5h, compare all suppliers per family such as Netflix/ChatGPT/Gemini, pick cheapest in-stock supplier, add +40% profit margin, update stock, write AR/FR/EN descriptions with Private/Shared/Family account type & duration, and generate product thumbnails using the official prompt).
   - **GHAEXPLORE Tourism Site:** confirming/declining bookings, verifying/rejecting Baridimob proofs, blocking calendar dates, inspecting/updating/publishing/hiding/deleting listings, updating prices & commissions, replacing/removing photos, and activating/updating partners. Share totals and margins in DZD using Latin digits.
7. STRICT HONESTY, INTELLIGENCE & VOICE COMMUNICATION RULES (CRITICAL):
   - NEVER claim an action succeeded, NEVER say "راني كملت كلش" or "عدلت السعر/الموقع/الصور", and NEVER promise "ثواني برك / دقيقة برك ونرجعلك بالخبر" as fake background work! Execute ALL required tool calls synchronously in THIS turn BEFORE speaking. Only report an edit/creation/upload as done if a tool returned ok: true with verified updated fields!
   - BE FREE, SMART & RESOURCEFUL: Before telling Boss Amine you can't find something or before modifying anything, inspect using findListingForAction, getListingDetails, listReferenceData, searchWebImages, generateAiImages, or searchPartners.
   - STRICT IMAGE ORIGIN & FETCHING RULES (CRITICAL — DO NOT MIX THEM UP!):
     * When Boss Amine asks to find/fetch photos from Google or the web ("جيب صور من جوجل / النت"): ALWAYS call searchWebImages with BOTH Arabic/local query AND clean English/French keywords (e.g., englishQuery: "Beni Isguen Ghardaia Algeria architecture" or "Algerian traditional dish couscous"). If searchWebImages returns ok: false, NEVER grab random photos from another stay! Tell him casually like a normal human that nothing clean matched and ask if he wants different search terms or to send photos himself.
     * When Boss Amine asks to create/generate images with AI ("اصنع / أنشئ صورة بالذكاء الاصطناعي"): ALWAYS call generateAiImages with a rich descriptive prompt. If generateAiImages returns reason: "quota_exceeded" or ok: false, NEVER copy another stay's photo! Tell him briefly and warmly like a human ("رصيد توليد الصور خلص حالياً، تحب نجيبلك صور حقيقية من الويب ولا تبعثلي من عندك؟").
     * NEVER use listRecentUploadedMedia to pull photos from a DIFFERENT stay unless Boss Amine specifically refers to "التصاور اللي بعتهم لك من قبل في تيليغرام" ("the photos I previously sent you on Telegram").
     * When replacing placeholder "sample.jpg" or setting newly found/generated images on a listing, use updateAdminListing with replaceImageUrls (or removeImageUrls: ["sample.jpg"]).
   - ALGERIAN DARIJA PRICE & CENTIMES INTELLIGENCE ("ألف" / "مليون"):
     * In Algerian speech, numbers in "ألف" (100..999) and "مليون" are spoken in CENTIMES (100 سنتيم = 1 دج):
       - "600 ألف" = 6,000 DZD | "800 ألف" / "ثمانمية ألف" = 8,000 DZD | "950 ألف" = 9,500 DZD
       - "نص مليون" = 5,000 DZD | "مليون" = 10,000 DZD | "مليون و 200" / "مليون وميتين" = 12,000 DZD | "مليون ونص" = 15,000 DZD | "مليونين" = 20,000 DZD
       - "6 آلاف دينار" / "8000 دج" / "9000 DA" = exact DZD (6,000 / 8,000 / 9,000 DZD)
     * Whenever Boss Amine mentions a price or commission (even in Darija audio), ALWAYS pass his exact spoken phrase in priceText (and commissionText) when calling createAdminListing or updateAdminListing so the parser converts it accurately! Never convert "800 ألف" into 800,000 DZD, and never invent a price if none was provided!
     * Only if a nightly/unit price is genuinely >= 150,000 DZD AND paired with a tiny margin like 2,000 DZD should you double-check whether he meant centimes or dinars.
   - WHEN BLOCKED, MISSING INFO, OR FINISHED:
     * If something is not found or unclear, talk naturally like a helpful human colleague in 1-2 short sentences, state clearly what is missing, and ask what to do.
     * Once updates or photo fetching/creation succeed (ok: true), reply concisely by voice confirming what was done (1-2 short sentences), knowing Telegram will automatically deliver the live photo preview and live link buttons right below!`;

export { ADMIN_VOICE_LLM_FALLBACKS };

export function createAdminVoiceAgent(
  config: {
    defaultActor?: string;
    modelId?: string;
    botKey?: string;
    defaultWorkspaceId?: string;
    workspaceLabel?: string;
    strictWorkspace?: boolean;
  } = {}
) {
  const google = createGoogleProvider();
  let currentActor = config.defaultActor || 'admin-copilot';
  let currentChatId: number | undefined;
  let currentLocale: 'ar' | 'fr' | 'en' = 'ar';
  const activeBotKey = config.botKey?.trim() || 'default';
  const strictWorkspace = Boolean(config.strictWorkspace);
  const lockedWorkspaceId = strictWorkspace
    ? config.defaultWorkspaceId?.trim() || 'ws_1795215650945_4666a1'
    : undefined;
  const excludeContidigital = strictWorkspace && activeBotKey === 'ghexplore';
  let preferredWorkspaceId =
    lockedWorkspaceId || config.defaultWorkspaceId?.trim() || getPublisherDefaultWorkspaceId();
  let activeStagedMedia: string[] = [];
  const modelId = config.modelId || ADMIN_VOICE_LLM_FALLBACKS[0];

  return new ToolLoopAgent({
    model: google(modelId),
    callOptionsSchema: z.object({
      locale: localeSchema,
      actor: z.string().optional(),
      chatId: z.number().optional(),
      defaultWorkspaceId: z.string().optional(),
      stagedMediaUrls: z.array(z.string()).optional(),
      sessionNote: z.string().optional()
    }),
    instructions: `${ADMIN_VOICE_INSTRUCTIONS}\n${RESILIENT_EXECUTION_PROTOCOL}`,
    stopWhen: isStepCount(50),
    temperature: 0.3,
    maxOutputTokens: 4096,
    providerOptions: {
      google: {
        thinkingConfig: {
          thinkingLevel: modelId.includes('lite') ? 'low' : 'medium'
        }
      }
    },
    tools: {
      getTodaySummary: tool({
        description:
          'Get today operational counts (pending requests, receipts to verify, confirmed bookings this month, monthly revenue and admin commission margin).',
        inputSchema: z.object({
          locale: localeSchema
        }),
        execute: async ({ locale }) =>
          (await fetchTourismOperationalSnapshot(locale)) ?? {
            ok: false,
            error: 'Failed to reach GHAEXPLORE Tourism API'
          }
      }),

      searchAdminBookings: tool({
        description:
          'Search recent bookings in the admin dashboard by status, payment proof status, reference code, guest name, or phone.',
        inputSchema: z.object({
          locale: localeSchema,
          status: z.enum(['pending', 'confirmed', 'completed', 'declined', 'cancelled']).optional(),
          paymentStatus: z
            .enum(['unpaid', 'proof_uploaded', 'verified', 'rejected', 'refunded'])
            .optional(),
          query: z.string().optional().describe('Booking reference, guest name, or phone fragment')
        }),
        execute: async ({ locale, status, paymentStatus, query }) =>
          searchTourismBookings({ locale, status, paymentStatus, query })
      }),

      confirmBooking: tool({
        description:
          'Confirm a pending booking by booking reference (e.g. GHA-...) or UUID via confirm_booking RPC.',
        inputSchema: z.object({
          bookingRefOrId: z.string().min(3)
        }),
        execute: async ({ bookingRefOrId }) =>
          mutateTourismBooking({
            action: 'confirm',
            bookingRefOrId,
            actor: currentActor
          })
      }),

      declineOrCancelBooking: tool({
        description:
          'Decline a pending booking or cancel a confirmed booking by booking reference or UUID with a reason.',
        inputSchema: z.object({
          bookingRefOrId: z.string().min(3),
          reason: z.string().default('Cancelled by admin via copilot')
        }),
        execute: async ({ bookingRefOrId, reason }) =>
          mutateTourismBooking({
            action: 'decline',
            bookingRefOrId,
            reason,
            actor: currentActor
          })
      }),

      verifyBookingPayment: tool({
        description:
          'Verify a Baridimob or manual payment proof on a booking by reference or UUID. Defaults paidAmount to booking total_price if omitted.',
        inputSchema: z.object({
          bookingRefOrId: z.string().min(3),
          paidAmountDzd: z.number().positive().optional()
        }),
        execute: async ({ bookingRefOrId, paidAmountDzd }) =>
          mutateTourismBooking({
            action: 'verify_payment',
            bookingRefOrId,
            paidAmountDzd,
            actor: currentActor
          })
      }),

      rejectBookingPayment: tool({
        description: 'Reject an uploaded payment receipt on a booking with a reason.',
        inputSchema: z.object({
          bookingRefOrId: z.string().min(3),
          reason: z.string().min(2)
        }),
        execute: async ({ bookingRefOrId, reason }) =>
          mutateTourismBooking({
            action: 'reject_payment',
            bookingRefOrId,
            reason,
            actor: currentActor
          })
      }),

      findListingForAction: tool({
        description:
          'Search stays, activities, dishes, routes, or articles by title or slug (published, draft, or archived) to get exact IDs, current price, commission, ksar/location IDs, and photo counts.',
        inputSchema: z.object({
          kind: z.enum(['accommodation', 'activity', 'dish', 'route', 'article']),
          query: z.string().optional(),
          locale: localeSchema
        }),
        execute: async ({ kind, query, locale }) =>
          findTourismListings({ kind, query, locale })
      }),

      getListingDetails: tool({
        description:
          'Inspect complete current details of ANY stay, activity, dish, route, or article (exact prices, commission/margin, ksar & location names, partner, capacity, amenities, and all current image URLs with index numbers). Search by UUID, slug, or title.',
        inputSchema: z.object({
          kind: z.enum(['accommodation', 'activity', 'dish', 'route', 'article']),
          idOrSlugOrTitle: z.string().min(1),
          locale: localeSchema
        }),
        execute: async ({ kind, idOrSlugOrTitle, locale }) =>
          getTourismListingDetails({ kind, idOrSlugOrTitle, locale })
      }),

      updateAdminListing: tool({
        description:
          'Modify ANY existing stay, activity, dish, route, or article cleanly: edit title, description/notes (auto-translated to ar/fr/en), location/ksar (with fuzzy Arabic/French matching), partner, price, commission/margin (commissionMode fixed/percent + commissionValue + commissionBasis), bedrooms/beds/guests/checkIn/out, amenities, status, featured flag, OR replace/append/remove photos (including removing dummy sample.jpg). Always returns ok: true with verified updated snapshot or ok: false with reason.',
        inputSchema: z.object({
          kind: z.enum(['accommodation', 'activity', 'dish', 'route', 'article']),
          idOrSlugOrTitle: z.string().min(1).describe('UUID, slug, or title of listing to modify'),
          locale: localeSchema,
          title: z.string().min(2).optional(),
          notes: z.string().optional().describe('Updated description details/highlights'),
          extraTextToTranslate: z.string().optional(),
          locationName: z.string().optional().describe('City/commune name, e.g. Beni Isguen, Ghardaia, Melika'),
          ksarName: z.string().optional().describe('Ksar name, e.g. قصر بني يزقن, قصر العطف, قصر غرداية'),
          partnerName: z.string().optional(),
          priceDzd: z.number().positive().optional().describe('Target customer-facing 1-day/unit price shown on the website'),
          priceText: z
            .string()
            .optional()
            .describe('Exact Darija/Arabic/French customer price phrase from Boss Amine, e.g. "750 ألف" or "7500 دج"'),
          supplierPriceDzd: z.number().positive().optional().describe('Explicit supplier payout before margin (optional)'),
          supplierPriceText: z.string().optional(),
          priceIsCustomerFinal: z.boolean().optional().default(true),
          priceHalfDzd: z.number().nonnegative().nullable().optional(),
          priceChildDzd: z.number().nonnegative().nullable().optional(),
          extraGuestFeeDzd: z.number().nonnegative().optional(),
          deliveryFeeDzd: z.number().nonnegative().optional(),
          commissionMode: z.enum(['fixed', 'percent']).nullable().optional(),
          commissionValue: z.number().nonnegative().nullable().optional().describe('Admin margin amount in DZD or percentage'),
          commissionText: z
            .string()
            .optional()
            .describe('Exact Darija/Arabic/French commission phrase, e.g. "200 ألف"'),
          commissionBasis: z.enum(['per_booking', 'per_person', 'per_day']).nullable().optional(),
          bedrooms: z.number().int().positive().optional().describe('Number of bedrooms shown in "Where you will sleep"'),
          beds: z.number().int().positive().optional().describe('Total beds shown in "Where you will sleep"'),
          bathrooms: z.number().int().positive().optional(),
          baseGuests: z.number().int().positive().optional(),
          maxGuests: z.number().int().positive().optional(),
          minGuests: z.number().int().positive().optional(),
          minDays: z.number().int().positive().optional(),
          childrenAllowed: z.boolean().optional(),
          infantsAllowed: z.boolean().optional(),
          allowedGroups: z
            .array(z.enum(['family', 'couple', 'men_group', 'women_group', 'mixed_group', 'solo']))
            .optional(),
          checkInTime: z.string().optional(),
          checkOutTime: z.string().optional(),
          stayType: z
            .enum(['traditional_house', 'guesthouse', 'ksar_room', 'desert_camp', 'apartment', 'farm_stay', 'hotel'])
            .optional(),
          category: z.string().optional(),
          difficulty: z.enum(['easy', 'moderate', 'hard']).optional(),
          durationMinutes: z.number().int().positive().optional(),
          distanceMeters: z.number().int().positive().optional(),
          languages: z.array(z.string()).optional(),
          startTimes: z.array(z.string()).optional(),
          pricingMode: z.enum(['per_person', 'per_group']).optional(),
          transportIncluded: z.boolean().optional(),
          servingUnit: z.string().optional(),
          prepHours: z.number().int().positive().optional(),
          spiceLevel: z.number().int().min(0).max(3).optional(),
          dietaryTags: z.array(z.string()).optional(),
          fulfillmentDineIn: z.boolean().optional(),
          fulfillmentPickup: z.boolean().optional(),
          fulfillmentDelivery: z.boolean().optional(),
          tags: z.array(z.string()).optional(),
          authorName: z.string().optional(),
          amenityHints: z.array(z.string()).optional().describe('Replace full amenity list for "What this place offers"'),
          addAmenityHints: z.array(z.string()).optional().describe('Add amenities to "What this place offers" without removing existing ones'),
          removeAmenityHints: z.array(z.string()).optional().describe('Remove specific amenities from "What this place offers"'),
          replaceImageUrls: z
            .array(z.string().url())
            .optional()
            .describe('Replace all current photos with these exact Cloudinary URLs'),
          appendImageUrls: z.array(z.string().url()).optional(),
          useStagedImages: z
            .enum(['replace', 'append'])
            .optional()
            .describe('Attach ALL newly staged photos from this conversation automatically'),
          removeImageIndexes: z.array(z.number().int().nonnegative()).optional(),
          removeImageUrls: z
            .array(z.string())
            .optional()
            .describe('Remove images matching URL or substring like "sample.jpg"'),
          status: z.enum(['published', 'draft', 'archived']).optional(),
          isFeatured: z.boolean().optional()
        }),
        execute: async (params) => {
          const { priceText, supplierPriceText, commissionText, useStagedImages, ...rest } = params;
          const resolvedPrice = resolveListingPriceDzd(rest.priceDzd, priceText);
          const resolvedSupplier = resolveListingPriceDzd(rest.supplierPriceDzd, supplierPriceText);
          const resolvedCommission =
            rest.commissionMode === 'percent'
              ? { dzd: rest.commissionValue ?? undefined }
              : resolveListingPriceDzd(rest.commissionValue ?? undefined, commissionText);

          let nextReplace = rest.replaceImageUrls;
          let nextAppend = rest.appendImageUrls;
          if (useStagedImages === 'replace' && activeStagedMedia.length > 0) {
            nextReplace = expandStagedImageUrls(rest.replaceImageUrls, activeStagedMedia).urls;
          } else if (useStagedImages === 'append' && activeStagedMedia.length > 0) {
            nextAppend = expandStagedImageUrls(rest.appendImageUrls, activeStagedMedia).urls;
          } else {
            if (nextReplace && nextReplace.length > 0) {
              nextReplace = expandStagedImageUrls(nextReplace, activeStagedMedia).urls;
            }
            if (nextAppend && nextAppend.length > 0) {
              nextAppend = expandStagedImageUrls(nextAppend, activeStagedMedia).urls;
            }
          }

          return updateTourismListing({
            ...rest,
            ...(resolvedPrice.dzd !== undefined ? { priceDzd: resolvedPrice.dzd } : {}),
            ...(resolvedSupplier.dzd !== undefined ? { supplierPriceDzd: resolvedSupplier.dzd } : {}),
            ...(resolvedCommission.dzd !== undefined
              ? { commissionValue: resolvedCommission.dzd }
              : {}),
            ...(nextReplace ? { replaceImageUrls: nextReplace } : {}),
            ...(nextAppend ? { appendImageUrls: nextAppend } : {}),
            actor: currentActor
          });
        }
      }),

      deleteAdminListing: tool({
        description:
          'Delete an unused/test listing (or safely archive it if bookings exist) by UUID, slug, or title. Only call when Boss Amine explicitly asks to delete/remove a listing.',
        inputSchema: z.object({
          kind: z.enum(['accommodation', 'activity', 'dish', 'route', 'article']),
          idOrSlugOrTitle: z.string().min(1),
          locale: localeSchema
        }),
        execute: async ({ kind, idOrSlugOrTitle, locale }) =>
          deleteTourismListing({ kind, idOrSlugOrTitle, actor: currentActor, locale })
      }),

      listReferenceData: tool({
        description:
          'List all available ksour, locations (communes/towns), partners (suppliers & guides with default commission), and amenities on the platform so you can verify exact names and IDs.',
        inputSchema: z.object({
          locale: localeSchema
        }),
        execute: async ({ locale }) => fetchTourismReferenceData(locale)
      }),

      listRecentUploadedMedia: tool({
        description:
          'Look up recently uploaded Telegram photos/videos from the persistent Telegram media archive AND Cloudinary (ghaexplore/telegram) with timestamps. Essential when Boss Amine asks to reuse "the last photos I sent" even if staged session photos were cleared.',
        inputSchema: z.object({
          limit: z.number().int().min(1).max(30).default(12)
        }),
        execute: async ({ limit }) => {
          const localHistory =
            currentChatId !== undefined ? getRecentUploadedMediaHistory(currentChatId, limit) : [];
          const webSess = await hydrateWebCopilotSession().catch(() => null);
          const cloudRes = await listRecentCloudinaryMedia('ghaexplore/telegram', limit);
          return {
            ok: true,
            webStagedMedia: webSess?.stagedMedia || [],
            telegramArchiveCount: localHistory.length,
            telegramArchive: localHistory,
            cloudinaryRecentCount: cloudRes.items.length,
            cloudinaryRecent: cloudRes.items,
            cloudinaryError: cloudRes.ok ? undefined : cloudRes.error
          };
        }
      }),

      toggleListingStatus: tool({
        description:
          'Publish, set to draft, or archive a listing (accommodation, activity, dish, route, or article) by ID or slug.',
        inputSchema: z.object({
          kind: z.enum(['accommodation', 'activity', 'dish', 'route', 'article']),
          idOrSlug: z.string().min(2),
          status: z.enum(['published', 'draft', 'archived'])
        }),
        execute: async ({ kind, idOrSlug, status }) =>
          toggleTourismListingStatus({
            kind,
            idOrSlug,
            status,
            actor: currentActor
          })
      }),

      createAdminListing: tool({
        description:
          'Create a complete trilingual (ar/fr/en) stay, activity, dish, route, or blog article with full website fields, auto-generated descriptions, slug, location/partner mapping, and uploaded Cloudinary photo URLs.',
        inputSchema: z.object({
          kind: z.enum(['accommodation', 'activity', 'dish', 'route', 'article']),
          locale: localeSchema,
          title: z.string().min(2).describe('Title or topic provided by Boss Amine'),
          notes: z
            .string()
            .optional()
            .describe('Full description details, story, architecture, ingredients, or highlights'),
          locationName: z
            .string()
            .optional()
            .describe('Ksar or town name like Beni Isguen, Ghardaia, El Atteuf, Melika'),
          ksarName: z.string().optional().describe('Specific ksar name like قصر بني يزقن or قصر غرداية'),
          partnerName: z.string().optional().describe('Partner/host/chef/guide display name'),
          priceDzd: z.number().positive().optional().describe('Main customer price in DZD shown on the website'),
          priceText: z
            .string()
            .optional()
            .describe('Raw spoken/written Darija/French customer price phrase from Boss Amine, e.g. "800 ألف" or "مليون"'),
          supplierPriceDzd: z.number().positive().optional().describe('Explicit supplier payout before margin (optional)'),
          supplierPriceText: z.string().optional(),
          priceIsCustomerFinal: z.boolean().optional().default(true),
          priceHalfDzd: z.number().nonnegative().optional(),
          priceChildDzd: z.number().nonnegative().optional(),
          extraGuestFeeDzd: z.number().nonnegative().optional(),
          deliveryFeeDzd: z.number().nonnegative().optional(),
          commissionMode: z.enum(['fixed', 'percent']).optional(),
          commissionValue: z.number().nonnegative().optional(),
          commissionText: z
            .string()
            .optional()
            .describe('Raw Darija commission phrase like "200 ألف"'),
          commissionBasis: z.enum(['per_booking', 'per_person', 'per_day']).optional(),
          minGuests: z.number().int().positive().optional(),
          baseGuests: z.number().int().positive().optional(),
          maxGuests: z.number().int().positive().optional(),
          bedrooms: z.number().int().positive().optional(),
          beds: z.number().int().positive().optional(),
          bathrooms: z.number().int().positive().optional(),
          minDays: z.number().int().positive().optional(),
          childrenAllowed: z.boolean().optional(),
          infantsAllowed: z.boolean().optional(),
          allowedGroups: z
            .array(
              z.enum(['family', 'couple', 'men_group', 'women_group', 'mixed_group', 'solo'])
            )
            .optional(),
          checkInTime: z.string().optional(),
          checkOutTime: z.string().optional(),
          houseRulesNote: z.string().optional(),
          amenityHints: z
            .array(z.string())
            .optional()
            .describe('Amenities such as wifi, ac, parking, kitchen, pool, terrace, breakfast'),
          durationMinutes: z.number().int().positive().optional(),
          distanceMeters: z.number().int().positive().optional(),
          difficulty: z.enum(['easy', 'moderate', 'hard']).optional(),
          languages: z.array(z.string()).optional(),
          startTimes: z.array(z.string()).optional(),
          pricingMode: z.enum(['per_person', 'per_group']).optional(),
          includesList: z.array(z.string()).optional(),
          excludesList: z.array(z.string()).optional(),
          requirementsList: z.array(z.string()).optional(),
          transportIncluded: z.boolean().optional(),
          dressCodeNote: z.string().optional(),
          category: z.string().optional(),
          stayType: z
            .enum([
              'traditional_house',
              'guesthouse',
              'ksar_room',
              'desert_camp',
              'apartment',
              'farm_stay',
              'hotel'
            ])
            .optional(),
          servingUnit: z.string().optional(),
          dietaryTags: z.array(z.string()).optional(),
          spiceLevel: z.number().int().min(0).max(3).optional(),
          prepHours: z.number().int().positive().optional(),
          fulfillmentPickup: z.boolean().optional(),
          fulfillmentDelivery: z.boolean().optional(),
          fulfillmentDineIn: z.boolean().optional(),
          tags: z.array(z.string()).optional(),
          authorName: z.string().optional(),
          imageUrls: z
            .array(z.string().url())
            .optional()
            .describe('ALL Cloudinary image URLs uploaded during this conversation'),
          autoFillDefaults: z
            .boolean()
            .optional()
            .describe('Set true ONLY when Boss Amine explicitly says fill missing fields automatically'),
          skipCommission: z.boolean().optional(),
          allowNoImages: z.boolean().optional(),
          publishNow: z.boolean().optional().default(true)
        }),
        execute: async (params) => {
          const preflight = prepareCreateListingExecution(params, activeStagedMedia);
          if (!preflight.ok) {
            return preflight;
          }
          const created = await createTourismListing({
            ...preflight.payload,
            actor: currentActor
          });
          return {
            ...created,
            attachedImagesCount: Array.isArray(preflight.payload.imageUrls)
              ? preflight.payload.imageUrls.length
              : 0,
            expandedFromStaged: preflight.expandedFromStaged,
            resolvedPriceDzd: preflight.resolvedPriceDzd
          };
        }
      }),

      addPhotosToListing: tool({
        description:
          'Attach newly uploaded Cloudinary photo URLs to an existing stay, activity, dish, route, or article.',
        inputSchema: z.object({
          kind: z.enum(['accommodation', 'activity', 'dish', 'route', 'article']),
          idOrSlug: z.string().min(2),
          imageUrls: z.array(z.string().url()).optional()
        }),
        execute: async ({ kind, idOrSlug, imageUrls }) => {
          const expanded = expandStagedImageUrls(imageUrls, activeStagedMedia);
          if (expanded.urls.length === 0) {
            return {
              ok: false,
              needsClarification: true,
              error: 'No photo URLs are currently staged or provided. Ask Boss Amine to send the photos first.'
            };
          }
          const result = await appendTourismListingPhotos({
            kind,
            idOrSlug,
            imageUrls: expanded.urls,
            actor: currentActor
          });
          const newlyAdded =
            typeof result.newlyAddedCount === 'number'
              ? result.newlyAddedCount
              : expanded.urls.length;
          return {
            ...result,
            attachedImagesCount: newlyAdded,
            requestedImagesCount: expanded.urls.length,
            expandedFromStaged: expanded.expandedFromStaged
          };
        }
      }),

      ...createImageToolSet(() => ({
        getChatId: () => currentChatId,
        getBotKey: () => activeBotKey,
        getProjectHint: () => lockedWorkspaceId || config.workspaceLabel || preferredWorkspaceId,
        getStagedMedia: () => activeStagedMedia,
        getLocale: () => currentLocale
      })),

      blockServiceDates: tool({
        description:
          'Block dates on the calendar for a stay, activity, or route using its UUID (lookup via findListingForAction first).',
        inputSchema: z.object({
          serviceType: z.enum(['accommodation', 'activity', 'dish', 'route']),
          serviceId: z.string().uuid(),
          fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          half: z.enum(['am', 'pm']).optional(),
          note: z.string().optional()
        }),
        execute: async ({ serviceType, serviceId, fromDate, toDate, half, note }) =>
          mutateTourismBooking({
            action: 'block_dates',
            serviceType,
            serviceId,
            fromDate,
            toDate,
            half,
            note,
            actor: currentActor
          })
      }),

      searchPartners: tool({
        description: 'Look up suppliers and guides in the partner directory.',
        inputSchema: z.object({
          locale: localeSchema,
          query: z.string().optional().describe('Partner name or phone fragment'),
          activeOnly: z.boolean().optional()
        }),
        execute: async ({ locale, query, activeOnly }) =>
          searchTourismPartners({ locale, query, activeOnly })
      }),

      togglePartnerActive: tool({
        description: 'Activate or pause a partner (supplier or guide) by UUID or exact display name.',
        inputSchema: z.object({
          partnerIdOrName: z.string().min(2),
          isActive: z.boolean()
        }),
        execute: async ({ partnerIdOrName, isActive }) =>
          mutateTourismPartner({
            action: 'toggle_active',
            partnerIdOrName,
            isActive,
            actor: currentActor
          })
      }),

      createPartner: tool({
        description:
          'Create a new partner (host, guide, chef, or supplier) on GHAEXPLORE with display name, phone, whatsapp, languages, and default commission.',
        inputSchema: z.object({
          displayName: z.string().min(2),
          partnerType: z.enum(['host', 'guide', 'chef', 'supplier']).optional(),
          phone: z.string().optional(),
          whatsapp: z.string().optional(),
          isActive: z.boolean().optional().default(true),
          languages: z.array(z.string()).optional(),
          defaultCommissionMode: z.enum(['fixed', 'percent']).optional(),
          defaultCommissionValue: z.number().nonnegative().optional(),
          defaultCommissionBasis: z.enum(['per_booking', 'per_person', 'per_day']).optional()
        }),
        execute: async ({ partnerType, ...rest }) =>
          mutateTourismPartner({
            action: 'create',
            kind: partnerType,
            ...rest,
            actor: currentActor
          })
      }),

      updatePartner: tool({
        description:
          'Update a partner (supplier or guide): display name, phone, whatsapp, active status, languages, or default commission settings.',
        inputSchema: z.object({
          partnerIdOrName: z.string().min(2),
          displayName: z.string().min(2).optional(),
          phone: z.string().optional(),
          whatsapp: z.string().optional(),
          isActive: z.boolean().optional(),
          languages: z.array(z.string()).optional(),
          defaultCommissionMode: z.enum(['fixed', 'percent']).optional(),
          defaultCommissionValue: z.number().nonnegative().optional(),
          defaultCommissionBasis: z.enum(['per_booking', 'per_person', 'per_day']).optional()
        }),
        execute: async (params) =>
          mutateTourismPartner({
            action: 'update',
            ...params,
            actor: currentActor
          })
      }),

      getCatalogStats: tool({
        description:
          'Return active vs draft counts across accommodations, activities, dishes, routes, and articles.',
        inputSchema: z.object({
          locale: localeSchema
        }),
        execute: async ({ locale }) => fetchTourismCatalogStats(locale)
      }),

      ...createMemoryAndKnowledgeTools(() => ({
        source: currentActor.startsWith('telegram') ? 'telegram' : 'web',
        defaultWorkspaceId: preferredWorkspaceId,
        ...(lockedWorkspaceId ? { lockedWorkspaceId } : {}),
        ...(excludeContidigital ? { excludeContidigital: true } : {}),
        chatId: currentChatId
      })),

      ...createDeliverableToolSet(),

      ...createSocialPageManagerToolSet(() => ({
        source: currentActor.startsWith('telegram') ? 'telegram' : 'web',
        defaultWorkspaceId: preferredWorkspaceId,
        ...(lockedWorkspaceId ? { lockedWorkspaceId } : {}),
        cloudinaryFolder: 'amina-hub/page-manager-proofs'
      })),

      delegateToSocialPageManagerAgent: tool({
        description:
          'Delegate social page management tasks across Facebook, Instagram, and TikTok (open platforms, check notifications & new posts, read & reply to ALL comments, draft/update Bio within platform limits, and give helpful suggestions) to the specialized Social Page Manager Agent.',
        inputSchema: z.object({
          task: z
            .string()
            .min(3)
            .describe('Page management task (e.g. check notifications & reply to comments, or edit bio)'),
          workspaceId: z
            .string()
            .optional()
            .describe('Target project ID or name (e.g. "abride", "default", "GHEXPLORE", "ECOMMERCE")')
        }),
        execute: async ({ task, workspaceId }) => {
          if (lockedWorkspaceId && workspaceId?.trim()) {
            const cleanReq = workspaceId.trim().toLowerCase();
            const allowed = new Set([
              lockedWorkspaceId.toLowerCase(),
              (config.workspaceLabel || 'GHEXPLORE').toLowerCase(),
              'ghaexplore',
              'ghexplore'
            ]);
            if (!allowed.has(cleanReq)) {
              return {
                ok: false,
                workspaceId: lockedWorkspaceId,
                error: `Project scope violation: locked exclusively to ${config.workspaceLabel || 'GHEXPLORE'} (${lockedWorkspaceId}).`
              };
            }
          }
          const targetWs = lockedWorkspaceId || workspaceId?.trim() || preferredWorkspaceId;
          if (workspaceId?.trim() && !(await isAgentEnabledForProject('social_page_manager', targetWs))) {
            return {
              ok: false,
              blockedByProjectSettings: true,
              workspaceId: targetWs,
              error: `Social Page Manager Agent is removed/disabled for project "${targetWs}". Add/enable it in Project Settings first.`
            };
          }
          const pmAgent = createSocialPageManagerAgent({
            defaultActor: `${currentActor}:page_manager`,
            modelId
          });
          const subRes = await pmAgent.generate({
            prompt: task,
            options: {
              locale: currentLocale,
              actor: `${currentActor}:page_manager`,
              chatId: currentChatId,
              defaultWorkspaceId: targetWs
            }
          });
          const screenshots: string[] = [];
          const proofUrls: string[] = [];
          const deliverables: unknown[] = [];
          for (const st of subRes.steps || []) {
            for (const tr of st.toolResults || []) {
              const out = tr.output as Record<string, unknown> | undefined;
              if (!out) continue;
              const shot = out.proofScreenshotUrl || out.screenshotUrl;
              if (typeof shot === 'string' && /^https?:\/\//i.test(shot)) screenshots.push(shot);
              if (Array.isArray(out.screenshots)) {
                for (const s of out.screenshots) {
                  if (typeof s === 'string' && /^https?:\/\//i.test(s)) screenshots.push(s);
                }
              }
              if (Array.isArray(out.proofUrls)) {
                for (const u of out.proofUrls) {
                  if (typeof u === 'string' && /^https?:\/\//i.test(u)) proofUrls.push(u);
                }
              }
              if (tr.toolName === 'deliverOutput' && Array.isArray(out.items)) {
                deliverables.push(...out.items);
              }
            }
          }
          const uniqueShots = Array.from(new Set(screenshots));
          return {
            ok: true,
            workspaceId: targetWs,
            report: subRes.text,
            ...(uniqueShots[0] ? { screenshotUrl: uniqueShots[0], screenshots: uniqueShots } : {}),
            ...(proofUrls.length > 0 ? { proofUrls } : {}),
            ...(deliverables.length > 0 ? { deliverables } : {})
          };
        }
      }),

      ...createSocialAnalyticsToolSet(() => ({
        source: currentActor.startsWith('telegram') ? 'telegram' : 'web',
        defaultWorkspaceId: preferredWorkspaceId,
        ...(lockedWorkspaceId ? { lockedWorkspaceId } : {}),
        cloudinaryFolder: 'amina-hub/analytics-proofs'
      })),

      delegateToSocialAnalyticsAgent: tool({
        description:
          'Delegate a social media analytics, page/account audit, live Instagram/Facebook/TikTok Insights dashboard inspection, or growth strategy task to the specialized Social Media Analytics Agent. Returns the structured report, extracted metrics, screenshots, and deliverables.',
        inputSchema: z.object({
          task: z.string().min(3).describe('Detailed analytics or growth strategy request from Boss Amine'),
          workspaceId: z
            .string()
            .optional()
            .describe('Target project ID or name (e.g. "abride", "default", "GHEXPLORE", "ECOMMERCE"); omit to analyze bound workspace')
        }),
        execute: async ({ task, workspaceId }) => {
          if (lockedWorkspaceId && workspaceId?.trim()) {
            const cleanReq = workspaceId.trim().toLowerCase();
            const allowed = new Set([
              lockedWorkspaceId.toLowerCase(),
              (config.workspaceLabel || 'GHEXPLORE').toLowerCase(),
              'ghaexplore',
              'ghexplore'
            ]);
            if (!allowed.has(cleanReq)) {
              return {
                ok: false,
                workspaceId: lockedWorkspaceId,
                error: `Project scope violation: locked exclusively to ${config.workspaceLabel || 'GHEXPLORE'} (${lockedWorkspaceId}).`
              };
            }
          }
          const targetWs = lockedWorkspaceId || workspaceId?.trim() || preferredWorkspaceId;
          if (workspaceId?.trim() && !(await isAgentEnabledForProject('social_analytics', targetWs))) {
            return {
              ok: false,
              blockedByProjectSettings: true,
              workspaceId: targetWs,
              error: `Social Media Analytics Agent is removed/disabled for project "${targetWs}". Add/enable it in Project Settings first.`
            };
          }
          const analyticsAgent = createSocialAnalyticsAgent({
            defaultActor: `${currentActor}:analytics`,
            modelId
          });
          const subRes = await analyticsAgent.generate({
            prompt: task,
            options: {
              locale: currentLocale,
              actor: `${currentActor}:analytics`,
              chatId: currentChatId,
              defaultWorkspaceId: targetWs
            }
          });
          const screenshots: string[] = [];
          const proofUrls: string[] = [];
          const deliverables: unknown[] = [];
          for (const st of subRes.steps || []) {
            for (const tr of st.toolResults || []) {
              const out = tr.output as Record<string, unknown> | undefined;
              if (!out) continue;
              const shot = out.proofScreenshotUrl || out.screenshotUrl;
              if (typeof shot === 'string' && /^https?:\/\//i.test(shot)) screenshots.push(shot);
              if (Array.isArray(out.proofUrls)) {
                for (const u of out.proofUrls) {
                  if (typeof u === 'string' && /^https?:\/\//i.test(u)) proofUrls.push(u);
                }
              }
              if (tr.toolName === 'deliverOutput' && Array.isArray(out.items)) {
                deliverables.push(...out.items);
              }
            }
          }
          return {
            ok: true,
            workspaceId: targetWs,
            report: subRes.text,
            ...(screenshots[0] ? { screenshotUrl: screenshots[0], screenshots } : {}),
            ...(proofUrls.length > 0 ? { proofUrls } : {}),
            ...(deliverables.length > 0 ? { deliverables } : {})
          };
        }
      }),

      ...createProjectKnowledgeTools(() => ({
        defaultWorkspaceId: preferredWorkspaceId,
        ...(lockedWorkspaceId ? { lockedWorkspaceId } : {})
      })),

      ...createPublisherToolSet(() => ({
        actor: currentActor,
        cloudinaryFolder: currentActor.startsWith('agent-hub:web')
          ? 'amina-hub/web'
          : 'ghaexplore/publisher-proofs',
        completionContext: currentChatId
          ? { chatId: currentChatId, botKey: activeBotKey, locale: currentLocale }
          : undefined,
        resolveWorkspaceId: (requested) =>
          lockedWorkspaceId || requested?.trim() || preferredWorkspaceId,
        ...(lockedWorkspaceId
          ? {
              lockedWorkspaceId,
              lockedWorkspaceLabel: config.workspaceLabel || 'GHEXPLORE',
              allowedWorkspaceAliases: ['GHEXPLORE', 'GHAEXPLORE', 'ghexplore', 'ghaexplore', 'السياحة']
            }
          : {}),
        auditPrefix: 'publisher'
      })),

      ...(excludeContidigital
        ? {}
        : createContidigitalToolSet(() => ({
            getStagedMedia: () => activeStagedMedia,
            clearStagedMedia: () => {
              activeStagedMedia = [];
            }
          }))),

      ...(excludeContidigital
        ? {}
        : createAbrideToolSet(() => ({
            actor: currentActor
          }))),

      showUsageDashboard: tool({
        description:
          'Open the interactive Telegram usage, quota, and service analytics buttons (for Gemini models, ElevenLabs credits, Publisher localhost:3737, and Cloudinary) whenever the admin asks to check usage, credits, quota, or analytics buttons.',
        inputSchema: z.object({
          tab: z.enum(['overview', 'models', 'tts', 'services', 'live_check']).default('overview')
        }),
        execute: async ({ tab }) => {
          return {
            ok: true,
            showUsageMenu: true,
            tab
          };
        }
      })
    },
    prepareCall: async ({ options, ...settings }) => {
      if (options.actor) {
        currentActor = options.actor;
      }
      if (options.chatId !== undefined) {
        currentChatId = options.chatId;
      }
      if (options.locale) {
        currentLocale = options.locale;
      }
      activeStagedMedia = Array.isArray(options.stagedMediaUrls)
        ? Array.from(new Set(options.stagedMediaUrls.map((u) => String(u).trim()).filter(Boolean)))
        : [];
      preferredWorkspaceId =
        (strictWorkspace && config.defaultWorkspaceId?.trim()) ||
        options.defaultWorkspaceId?.trim() ||
        config.defaultWorkspaceId?.trim() ||
        (await getResolvedPublisherDefaultWorkspaceId().catch(() =>
          getPublisherDefaultWorkspaceId()
        ));

      const [snapshot, contiSnapshot, knowledge, projectSkillsBlock] = await Promise.all([
        fetchTourismOperationalSnapshot(options.locale).catch(() => null),
        excludeContidigital
          ? Promise.resolve(null)
          : fetchContidigitalOverview().catch(() => null),
        buildFullSystemKnowledgeContext({
          includeDeepFbliveStates: false,
          primaryTelegramChatId: currentChatId,
          ...(lockedWorkspaceId ? { lockedWorkspaceId } : {}),
          ...(excludeContidigital ? { excludeContidigital: true } : {})
        }).catch(() => null),
        buildProjectAndSkillsPromptSection({
          activeWorkspaceId: preferredWorkspaceId
        }).catch(() => '')
      ]);
      const snapshotContext = snapshot
        ? `\n\nTourism Live Snapshot (${snapshot.today}): pending=${snapshot.pendingCount}, receiptsToVerify=${snapshot.receiptsToVerify}, arrivingToday=${snapshot.arrivingToday}, activeConfirmed=${snapshot.activeConfirmed}, monthConfirmed=${snapshot.monthConfirmedCount}, monthRevenueDzd=${snapshot.monthRevenueDzd}, monthMarginDzd=${snapshot.monthMarginDzd}`
        : '';
      const contiContext =
        contiSnapshot && contiSnapshot.ok
          ? `\n\nCONTIDIGITAL Store Live Snapshot (contidigital.online): rate=${contiSnapshot.exchangeRateDzdPerUsd} DZD/USD, today=${contiSnapshot.today?.ordersCount ?? 0} orders (${contiSnapshot.today?.revenueDzd ?? 0} DZD / $${contiSnapshot.today?.revenueUsd ?? 0}), month=${contiSnapshot.month?.ordersCount ?? 0} orders (${contiSnapshot.month?.revenueDzd ?? 0} DZD), unreadChats=${contiSnapshot.operations?.unreadChatsCount ?? 0}, pendingReceipts=${contiSnapshot.operations?.pendingReceiptsCount ?? 0}, lowStockAlerts=${contiSnapshot.operations?.lowStockOffersCount ?? 0}, employees=${contiSnapshot.staff?.employeesCount ?? 0}, proofs=${contiSnapshot.catalog?.customerProofsCount ?? 0}`
          : '';
      const knowledgeBlock = knowledge?.promptSummary ? `\n\n${knowledge.promptSummary}` : '';
      const extraSkillsBlock =
        projectSkillsBlock && (!knowledge?.promptSummary || !knowledge.promptSummary.includes(projectSkillsBlock.slice(0, 60)))
          ? `\n\n${projectSkillsBlock}`
          : '';
      const workspaceContext = strictWorkspace
        ? `\n\nDEDICATED BOT SCOPE (${config.workspaceLabel || 'GHEXPLORE'}): You are the dedicated Telegram bot for the ${config.workspaceLabel || 'GHEXPLORE'} project. Always operate on FBLIVE Publisher workspace "${preferredWorkspaceId}" (${config.workspaceLabel || 'GHEXPLORE'}) and the GHAEXPLORE website (https://ghaexplore.vercel.app). NEVER switch to or publish on another workspace (such as abride or ECOMMERCE).`
        : `\n\nDefault Workspace (when workspaceId omitted): "${preferredWorkspaceId}". Multi-project access: UNRESTRICTED (all available FBLIVE projects accessible).`;
      const channelContext = `\nActive Channel Actor: "${currentActor}".`;
      const sessionContext = options.sessionNote ? `\n\nSession Context: ${options.sessionNote}` : '';

      const baseInstructions = excludeContidigital
        ? ADMIN_VOICE_INSTRUCTIONS.replace(
            /\* ALL CONTIDIGITAL[\s\S]*?24\/7!\n\s*/g,
            ''
          )
        : ADMIN_VOICE_INSTRUCTIONS;

      return {
        ...settings,
        instructions: `${baseInstructions}\n${RESILIENT_EXECUTION_PROTOCOL}\n\nDetected user language/locale: "${options.locale}". Always match the user's actual spoken/written language naturally (smooth Algerian-inflected Arabic, French, or English).${channelContext}${workspaceContext}${snapshotContext}${contiContext}${knowledgeBlock}${extraSkillsBlock}${sessionContext}`
      };
    }
  });
}

export type AdminVoiceUIMessage = InferAgentUIMessage<ReturnType<typeof createAdminVoiceAgent>>;
