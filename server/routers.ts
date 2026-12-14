import { COOKIE_NAME } from "@shared/const";
import crypto from "node:crypto";
import { SignJWT } from "jose";
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { createAgentSessionToken } from "./_core/agentSession";
import { getSessionCookieOptions } from "./_core/cookies";
import { sendLeadNotificationEmail } from "./_core/email";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, agentProcedure, publicProcedure, router } from "./_core/trpc";
import {
  authenticateAgent,
  createAgentProperty,
  createLeadSubmission,
  createStaffAccount,
  createTestimonial,
  deletePropertyById,
  deleteStaffAccount,
  deleteTestimonial,
  ensureCmsSeedData,
  ensureDefaultAgentAccounts,
  getHomepagePayload,
  getMarketingSection,
  getProjects,
  getPropertyById,
  getSiteSettings,
  listAgentProperties,
  listAllProperties,
  listAllTestimonials,
  listLeadSubmissions,
  listPublishedProperties,
  listPublishedProjects,
  passwordFromAgentEmail,
  listStaffAccounts,
  updateMarketingSection as saveMarketingSection,
  updateProjects,
  updatePropertyById,
  updateSiteSettings,
  updateStaffAccount,
  updateTestimonial,
  hashAgentPassword,
  listCrmLeads,
  getCrmLeadById,
  createCrmLead,
  updateCrmLead,
  deleteCrmLead,
  bulkImportCrmLeads,
  deduplicateCrmLeads,
  listFollowUps,
  getFollowUpById,
  createFollowUp,
  updateFollowUp,
  deleteFollowUp,
  listTasks,
  getTaskById,
  createTask,
  updateTask,
  deleteTask,
  listPropertyMatches,
  getPropertyMatchById,
  createPropertyMatch,
  updatePropertyMatch,
  deletePropertyMatch,
  listMarketingActions,
  getMarketingActionById,
  createMarketingAction,
  updateMarketingAction,
  markMarketingActionSent,
  getWeeklyMarketingPayload,
  listMessageTemplates,
  getMessageTemplateById,
  getActiveMessageTemplate,
  createMessageTemplate,
  updateMessageTemplate,
  deleteMessageTemplate,
  listFinanceEntries,
  getFinanceEntryById,
  createFinanceEntry,
  updateFinanceEntry,
  deleteFinanceEntry,
  summarizeFinanceEntries,
  listDocuments,
  getDocumentById,
  createDocument,
  deleteDocument,
  listMeetings,
  getMeetingById,
  createMeeting,
  updateMeeting,
  deleteMeeting,
  listActivityLog,
  adjustActivityLog,
} from "./db";
import { storagePut } from "./storage";
import { sendWhatsApp } from "./greenApi";

const imageInputSchema = z.object({
  name: z.string().min(1),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm", "video/quicktime"]),
  dataBase64: z.string().min(1),
});

const storedOrUploadedImageSchema = z.union([imageInputSchema, z.string().url(), z.null()]).optional();
const mediaInputSchema = imageInputSchema;
const storedOrUploadedMediaSchema = z.union([mediaInputSchema, z.string().min(1), z.null()]).optional();

const propertyInputSchema = z.object({
  agentId: z.number().int().positive().optional(),
  title: z.string().min(2),
  address: z.string().min(2),
  street: z.string().trim().optional().nullable(),
  neighborhood: z.string().min(2),
  city: z.string().min(2).default("ירושלים"),
  price: z.number().int().positive(),
  rooms: z.number().int().positive(),
  sqm: z.number().int().positive(),
  builtSqm: z.number().int().positive().optional().nullable(),
  outdoorSpace: z.string().trim().optional().nullable(),
  floor: z.number().int().optional().nullable(),
  status: z.enum(["חדש", "בלעדי", "למכירה", "להשכרה", "נמכר", "הושכר"]),
  description: z.string().min(10),
  descriptionHtml: z.string().optional().nullable(),
  isPublished: z.boolean().default(true),
  featuredImageIndex: z.number().int().min(0).optional().nullable(),
  featuredImageUrl: z.string().min(1).optional().nullable(),
  images: z.array(imageInputSchema).max(12).default([]),
});

const staffInputSchema = z.object({
  accountRole: z.enum(["agent", "admin"]).default("agent"),
  name: z.string().min(2),
  email: z.string().email(),
  phone: z.string().min(6),
  password: z.string().min(6).optional(),
  roleTitle: z.string().min(2),
  bio: z.string().optional().nullable(),
  photoUrl: storedOrUploadedImageSchema,
  sortOrder: z.number().int().default(0),
  isFeaturedOnHomepage: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

const testimonialInputSchema = z.object({
  quote: z.string().min(4),
  sourceName: z.string().min(2),
  sourceLabel: z.string().min(2).default("WhatsApp"),
  stars: z.number().int().min(1).max(5).default(5),
  whatsappImageUrl: storedOrUploadedMediaSchema,
  posterUrl: storedOrUploadedImageSchema,
  displayOrder: z.number().int().min(1).default(1),
  isPublished: z.boolean().default(true),
});

const siteSettingsInputSchema = z.object({
  siteName: z.string().min(2).optional(),
  headerLogoUrl: storedOrUploadedImageSchema,
  footerLogoUrl: storedOrUploadedImageSchema,
  heroBackgroundUrl: storedOrUploadedImageSchema,
  shayAboutImageUrl: storedOrUploadedImageSchema,
  heroHeadline: z.string().min(2).optional(),
  heroTypingText: z.string().min(2).optional(),
  whatsappLink: z.string().url().optional(),
  officePhone: z.string().min(6).optional(),
  aboutTitle: z.string().min(2).optional(),
  aboutSubtitle: z.string().min(2).optional(),
  footerSlogan: z.string().min(2).optional(),
});

const marketingSectionItemInputSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  type: z.enum(["image", "video"]),
  mediaUrl: storedOrUploadedMediaSchema,
  posterUrl: storedOrUploadedMediaSchema,
});

const marketingSectionInputSchema = z.object({
  eyebrow: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().min(1),
  highlights: z.array(z.string()).min(1).max(10),
  items: z.array(marketingSectionItemInputSchema).min(1).max(10),
});

const projectInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  title: z.string().trim().min(2),
  neighborhood: z.string().trim().min(2),
  city: z.string().trim().min(2).default("ירושלים"),
  description: z.string().trim().min(2),
  status: z.enum(["בקרוב", "בשיווק", "הושלם"]).default("בשיווק"),
  coverImageUrl: storedOrUploadedImageSchema,
  isPublished: z.boolean().default(false),
  sortOrder: z.number().int().min(0).default(0),
});

const leadInputSchema = z.object({
  fullName: z.string().min(2),
  phone: z.string().min(6),
  neighborhood: z.string().min(2).nullable(),
  rooms: z.number().int().positive().nullable(),
  sqm: z.number().int().positive().nullable(),
  notes: z.string().optional().nullable(),
  source: z.string().trim().max(120).optional().nullable(),
  leadType: z.string().trim().max(120).optional().nullable(),
  marketingConsent: z.boolean().optional().default(false),
});

const marketingInputSchema = z.object({
  neighborhood: z.string().trim().default(""),
  street: z.string().trim().default(""),
  floor: z.string().trim().default(""),
  rooms: z.string().trim().default(""),
  sqm: z.string().trim().default(""),
  balcony: z.string().trim().default(""),
  elevator: z.boolean().default(false),
  parking: z.boolean().default(false),
  storage: z.boolean().default(false),
  renovated: z.boolean().default(false),
  price: z.string().trim().default(""),
  exclusive: z.boolean().default(false),
  notes: z.string().trim().default(""),
});

const cmaInputSchema = z.object({
  city: z.string().trim().default(""),
  neighborhood: z.string().trim().min(2),
  street: z.string().trim().default(""),
  houseNumber: z.string().trim().default(""),
  rooms: z.string().trim().min(1),
  floor: z.string().trim().default(""),
  minSqm: z.string().trim().default(""),
  maxSqm: z.string().trim().default(""),
  notes: z.string().trim().default(""),
  recaptchaToken: z.string().trim().min(1).optional(),
});

const cmaAiSummarySchema = z.object({
  marketAnalysis: z.string().min(20),
  recommendedRange: z.object({
    min: z.number().positive(),
    max: z.number().positive(),
  }),
  averagePricePerSqm: z.number().positive(),
  sellerRecommendation: z.string().min(20),
});

const followupSchema = z.object({
  leadId: z.number().int().positive(),
  scheduledDate: z.string().min(1),
  type: z.enum(["call", "whatsapp", "email", "meeting"]),
  note: z.string().optional().nullable(),
  status: z.enum(["pending", "done", "cancelled"]).default("pending"),
});

const taskSchema = z.object({
  title: z.string().min(2),
  description: z.string().optional().nullable(),
  dueDate: z.string().optional().nullable(),
  priority: z.enum(["low", "medium", "high"]).default("medium"),
  status: z.enum(["open", "in_progress", "done"]).default("open"),
  leadId: z.number().int().positive().optional().nullable(),
  propertyId: z.number().int().positive().optional().nullable(),
});

const messageTemplateSchema = z.object({
  name: z.string().min(2),
  type: z.enum(["shabbat", "exclusivity", "followup", "general"]),
  content: z.string().min(2),
  imageUrl: z.string().url().optional().nullable(),
  isActive: z.boolean().default(true),
});

const marketingActionSchema = z.object({
  propertyId: z.number().int().positive().optional().nullable(),
  weekNumber: z.number().int().min(1).max(53),
  year: z.number().int().min(2000).max(3000),
  templateId: z.number().int().positive().optional().nullable(),
  customMessage: z.string().optional().nullable(),
  marketingFields: z.record(z.string(), z.string()).optional(),
  leadId: z.number().int().positive().optional().nullable(),
  actionDate: z.string().optional().nullable(),
  maxOffer: z.number().nonnegative().optional().nullable(),
  visitorsCount: z.number().int().nonnegative().optional().nullable(),
  targetAudience: z.enum(["all", "buyers", "sellers", "investors"]).default("all"),
  status: z.enum(["draft", "scheduled", "sent"]).default("draft"),
});

const financeEntrySchema = z.object({
  type: z.enum(["income", "expense"]),
  category: z.string().min(1),
  amount: z.number().positive(),
  vatAmount: z.number().nonnegative().optional(),
  date: z.string().min(1),
  description: z.string().optional().nullable(),
  propertyId: z.number().int().positive().optional().nullable(),
  leadId: z.number().int().positive().optional().nullable(),
});

const documentUploadSchema = z.object({
  name: z.string().min(1),
  type: z.enum(["contract", "appraisal", "id", "power_of_attorney", "other"]),
  mimeType: z.string().min(1),
  dataBase64: z.string().min(1),
  leadId: z.number().int().positive().optional().nullable(),
  propertyId: z.number().int().positive().optional().nullable(),
  notes: z.string().optional().nullable(),
  folderId: z.number().int().positive().optional().nullable(),
  folderName: z.string().optional(),
});

const meetingSchema = z.object({
  leadId: z.number().int().positive().optional().nullable(),
  title: z.string().min(2),
  date: z.string().min(1),
  time: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

const activityTypeSchema = z.enum(["meetings", "buyer_tours", "calls", "followups", "recruitments"]);

const CMA_DEFAULT_CITY_NAME = "ירושלים";
const NADLAN_NEIGHBORHOOD_INDEX_TTL_MS = 1000 * 60 * 60 * 6;
const GOVMAP_BROWSER_HEADERS = {
  Accept: "application/json",
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  Referer: "https://www.govmap.gov.il/",
  Origin: "https://www.govmap.gov.il",
};
const NADLAN_API_BASE = "https://api.nadlan.gov.il";
const NADLAN_PUBLIC_SIGNING_SECRET = "90c3e620192348f1bd46fcd9138c3c68";

type GovmapAutocompletePayload = {
  results?: Array<{
    id?: string;
    text?: string;
    type?: string;
    shape?: string;
  }>;
};

type GovmapAutocompleteResult = NonNullable<GovmapAutocompletePayload["results"]>[number];

type GovmapDealLocator = {
  dealscount?: string;
  settlementNameHeb?: string | null;
  streetNameHeb?: string | null;
  houseNum?: number | null;
  polygon_id?: string;
};

type GovmapNeighborhoodDealsPayload = {
  totalCount?: string;
  data?: Array<{
    dealId?: number;
    dealAmount?: number;
    dealDate?: string;
    settlementNameHeb?: string;
    streetNameHeb?: string | null;
    houseNum?: number | null;
    floorNo?: string | null;
    assetArea?: number | null;
    assetRoomNum?: number | null;
    propertyTypeDescription?: string | null;
    dealNatureDescription?: string | null;
    neighborhood?: string | null;
  }>;
};

type NadlanDealDataPayload = {
  data?: {
    items?: unknown[];
    total_rows?: number;
  };
  statusCode?: number;
  message?: string;
};

type GovmapDeal = NonNullable<GovmapNeighborhoodDealsPayload["data"]>[number];

function asGovmapArray<T>(payload: unknown, keys: string[] = ["data", "results", "items", "deals"]): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (!payload || typeof payload !== "object") return [];

  const record = payload as Record<string, unknown>;
  for (const key of keys) {
    if (Array.isArray(record[key])) return record[key] as T[];
  }

  return [];
}

function asFiniteNumber(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const normalized = value.replace(/₪/g, "").replace(/,/g, "").trim();
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function asText(value: unknown) {
  return value == null ? "" : String(value).trim();
}

function normalizeGovmapDate(value: unknown) {
  const raw = asText(value);
  if (!raw) return "";

  const israeliDate = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (israeliDate) {
    const [, day, month, year] = israeliDate;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  return raw;
}

function normalizeGovmapDeal(raw: unknown): GovmapDeal | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const rawAddress = asText(item.address ?? (Array.isArray(item.addresses) ? item.addresses[0] : ""));
  const addressMatch = rawAddress.match(/^(.*?)(?:\s+)(\d+(?:[./-]\d+)?)$/);
  const dealAmount = asFiniteNumber(item.dealAmount ?? item.deal_amount ?? item.price ?? item.amount);
  const assetArea = asFiniteNumber(item.assetArea ?? item.asset_area ?? item.sqm ?? item.area);
  const assetRoomNum = asFiniteNumber(item.assetRoomNum ?? item.asset_room_num ?? item.rooms ?? item.roomNum);
  const dealId = asFiniteNumber(item.dealId ?? item.deal_id ?? item.assetId ?? item.asset_id ?? item.id);
  const dealDate = normalizeGovmapDate(item.dealDate ?? item.deal_date ?? item.date ?? item.transactionDate);

  if (dealId == null || dealAmount == null || !dealDate) return null;

  return {
    dealId,
    dealAmount,
    dealDate,
    settlementNameHeb: asText(item.settlementNameHeb ?? item.settlement_name ?? item.settlement ?? item.setlName ?? item.city ?? item.cityName),
    streetNameHeb: asText(item.streetNameHeb ?? item.street_name ?? item.street ?? item.streetName ?? addressMatch?.[1]) || null,
    houseNum: asFiniteNumber(item.houseNum ?? item.house_number ?? item.houseNumber ?? addressMatch?.[2]),
    floorNo: asText(item.floorNo ?? item.floor ?? item.floorNumber ?? item.floor_num) || null,
    assetArea: assetArea ?? asFiniteNumber(item.assetAreaSqm ?? item.size),
    assetRoomNum: assetRoomNum ?? asFiniteNumber(item.roomNum ?? item.room_num),
    propertyTypeDescription: asText(item.propertyTypeDescription ?? item.property_type ?? item.propertyType) || null,
    dealNatureDescription: asText(item.dealNatureDescription ?? item.deal_nature ?? item.dealNature) || null,
    neighborhood: asText(item.neighborhood ?? item.neighborhoodName ?? item.neighborhood_name) || null,
  };
}

function stableDealId(value: string, index: number) {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) || index + 1;
}

function normalizeOverDeal(raw: unknown, index: number): GovmapDeal | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const addresses = Array.isArray(item.addresses) ? item.addresses.map(asText).filter(Boolean) : [];
  const address = addresses[0] ?? asText(item.address);
  const addressMatch = address.match(/^(.*?)(?:\s+)(\d+(?:[./-]\d+)?)$/);
  const streetNameHeb = asText(item.streetNameHeb ?? item.streetName ?? (addressMatch?.[1] ?? ""));
  const houseNum = asFiniteNumber(item.houseNum ?? item.houseNumber ?? (addressMatch?.[2] ?? ""));
  const dealAmount = asFiniteNumber(item.amount ?? item.dealAmount ?? item.price);
  const assetArea = asFiniteNumber(item.area_sqm ?? item.assetArea ?? item.area);
  const assetRoomNum = asFiniteNumber(item.rooms ?? item.assetRoomNum);
  const dealDate = normalizeGovmapDate(item.date ?? item.dealDate ?? item.date_src);
  if (dealAmount == null || !dealDate) return null;

  return {
    dealId: stableDealId(`${dealDate}|${dealAmount}|${address}|${index}`, index),
    dealAmount,
    dealDate,
    settlementNameHeb: asText(item.settlement),
    streetNameHeb: streetNameHeb || null,
    houseNum,
    floorNo: asText(item.floor) || null,
    assetArea,
    assetRoomNum,
    propertyTypeDescription: asText(item.nature) || null,
    dealNatureDescription: asText(item.nature) || null,
    neighborhood: null,
  };
}

async function fetchOverDeals(
  input: z.infer<typeof cmaInputSchema>,
  houseNumberOverride = input.houseNumber.trim(),
  streetOverride = input.street.trim(),
) {
  const params = new URLSearchParams({
    settlement: input.city.trim() || CMA_DEFAULT_CITY_NAME,
    limit: "200",
    sort: "date_desc",
  });
  if (streetOverride) params.set("street", streetOverride);
  if (houseNumberOverride) params.set("house", houseNumberOverride);

  const response = await fetch(`https://www.over.org.il/api/deals/search?${params.toString()}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("לא הצלחנו לטעון עסקאות ממקור הגיבוי.");

  const payload = await response.json();
  return asGovmapArray<unknown>(payload, ["data", "results"])
    .map(normalizeOverDeal)
    .filter((deal): deal is GovmapDeal => Boolean(deal));
}

async function fetchOverAddressDeals(input: z.infer<typeof cmaInputSchema>) {
  if (!input.street.trim() || !input.houseNumber.trim()) return [] as GovmapDeal[];

  const addressUrl = new URL("https://www.over.org.il/api/nadlan/address");
  addressUrl.searchParams.set("city", input.city.trim() || CMA_DEFAULT_CITY_NAME);
  addressUrl.searchParams.set("street", input.street.trim());
  addressUrl.searchParams.set("number", input.houseNumber.trim());

  const addressResponse = await fetch(addressUrl, { headers: { Accept: "application/json" } });
  if (!addressResponse.ok) return [] as GovmapDeal[];

  const addressPayload = await addressResponse.json();
  const addressRows = asGovmapArray<Record<string, unknown>>(addressPayload, ["data", "results"]);
  const identity = addressRows[0]?.identity as Record<string, unknown> | undefined;
  const gush = asFiniteNumber(identity?.gush);
  const helka = asFiniteNumber(identity?.helka);
  if (gush == null || helka == null) return [] as GovmapDeal[];

  const dealsUrl = new URL(`https://www.over.org.il/api/nadlan/parcel/${gush}/${helka}/deals`);
  dealsUrl.searchParams.set("limit", "200");
  const dealsResponse = await fetch(dealsUrl, { headers: { Accept: "application/json" } });
  if (!dealsResponse.ok) return [] as GovmapDeal[];

  const dealsPayload = await dealsResponse.json();
  return asGovmapArray<unknown>(dealsPayload, ["data", "results"])
    .map((deal) => ({
      ...(deal && typeof deal === "object" ? deal : {}),
      address: `${input.street.trim()} ${input.houseNumber.trim()}`,
      streetNameHeb: input.street.trim(),
      houseNum: input.houseNumber.trim(),
      settlement: input.city.trim() || CMA_DEFAULT_CITY_NAME,
    }))
    .map(normalizeOverDeal)
    .filter((deal): deal is GovmapDeal => Boolean(deal));
}

async function fetchNadlanServerRecaptchaToken(clientToken: string) {
  const response = await fetch(`${NADLAN_API_BASE}/token-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: clientToken }),
  });
  if (!response.ok) return null;

  const payload = (await response.json()) as { token?: string; body?: string };
  if (payload.token) return payload.token.replace(/"/g, "");
  if (payload.body) {
    try {
      const nested = JSON.parse(payload.body) as { token?: string };
      return nested.token?.replace(/"/g, "") ?? null;
    } catch {
      return null;
    }
  }
  return null;
}

async function signNadlanPayload(payload: Record<string, unknown>, reverse = false) {
  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .sign(new TextEncoder().encode(NADLAN_PUBLIC_SIGNING_SECRET));
  return reverse ? token.split("").reverse().join("") : token;
}

function decodeNadlanDealData(raw: string): NadlanDealDataPayload | null {
  try {
    const decoded = gunzipSync(Buffer.from(raw, "base64")).toString("utf8");
    return JSON.parse(decoded) as NadlanDealDataPayload;
  } catch {
    try {
      return JSON.parse(raw) as NadlanDealDataPayload;
    } catch {
      return null;
    }
  }
}

async function fetchNadlanDealData(
  baseName: string,
  baseId: number | string,
  clientRecaptchaToken: string,
  input: z.infer<typeof cmaInputSchema>,
) {
  const recaptchaToken = await fetchNadlanServerRecaptchaToken(clientRecaptchaToken);
  if (!recaptchaToken) return [] as GovmapDeal[];

  const payload: Record<string, unknown> = {
    base_id: String(baseId),
    base_name: baseName,
    fetch_number: 1,
    type_order: "dealDate_down",
    token: recaptchaToken,
  };
  const rooms = parseNumericInput(input.rooms);
  if (rooms != null) payload.room_num = String(rooms);

  const now = Math.floor(Date.now() / 1000);
  const simpleToken = await signNadlanPayload({
    domain: "www.nadlan.gov.il",
    exp: now + 300,
  });
  payload.sk = simpleToken;
  payload.exp = now + 300;
  payload.domain = "www.nadlan.gov.il";

  const signedPayload = await signNadlanPayload(payload, true);
  const response = await fetch(`${NADLAN_API_BASE}/deal-data`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ "##": signedPayload }),
  });
  if (!response.ok) return [] as GovmapDeal[];

  const responseText = await response.text();
  const decoded = decodeNadlanDealData(responseText);
  const items = Array.isArray(decoded?.data?.items) ? decoded.data.items : [];
  return items
    .map((item) => normalizeGovmapDeal(item))
    .filter((deal): deal is GovmapDeal => Boolean(deal));
}

type NadlanNeighborhoodIndexEntry = {
  UNIQ_ID_OLD?: number;
};

type NadlanNeighborhoodPage = {
  neighborhoodId?: number;
  neighborhoodName?: string;
  settlementID?: number;
  settlementName?: string;
  otherNeighborhoodStreets?: Array<{
    id?: number;
    title?: string;
  }>;
  trends?: {
    rooms?: Array<{
      numRooms?: number;
      summary?: {
        lastYearAvgPrice?: number | null;
        priceDifferencePercentage?: number | null;
      };
    }>;
    indexes?: {
      SquareMeter?: number | null;
    };
  };
};

type CmaComparableDeal = {
  dealId: number;
  address: string;
  street: string;
  neighborhood: string;
  rooms: number | null;
  sqm: number | null;
  floor: string | null;
  nonBuiltSqm: number | null;
  price: number;
  pricePerSqm: number | null;
  matchScore: number;
  matchLevel: "high" | "medium" | "low";
  matchLabel: string;
  matchReason: string;
  dealDate: string;
  propertyType: string;
};

type CmaStreetSuggestion = {
  street: string;
  searchUrl: string;
  searchQuery: string;
};

type CmaAiSummary = z.infer<typeof cmaAiSummarySchema>;

const CMA_MAX_PRICE_PER_SQM_SPREAD = 15_000;
const CMA_MIN_DEAL_PRICE = 1_500_000;
const CMA_MATCH_MIN_QUALITY_SCORE = 58;

let cachedNadlanNeighborhoodIndex: Record<string, NadlanNeighborhoodIndexEntry> | null = null;
let cachedNadlanNeighborhoodIndexFetchedAt = 0;

function extractMarketingSection(raw: string, pattern: RegExp) {
  const match = raw.match(pattern);
  return match ? match[1].trim() : "";
}

function buildMarketingPrompt(input: z.infer<typeof marketingInputSchema>, agentPhone?: string | null) {
  const details = [
    "עיר: ירושלים",
    input.neighborhood && `שכונה: ${input.neighborhood}`,
    input.street && `רחוב: ${input.street}`,
    input.floor && `קומה: ${input.floor}`,
    input.rooms && `חדרים: ${input.rooms}`,
    input.sqm && `מ"ר בנוי: ${input.sqm}`,
    input.balcony && `מרפסת/גינה: ${input.balcony}`,
    input.elevator && "מעלית: יש",
    input.parking && "חניה: יש",
    input.storage && "מחסן: יש",
    input.renovated && "מצב שיפוץ: משופץ",
    input.price && `מחיר: ${Number(input.price).toLocaleString("he-IL")} ₪`,
    input.exclusive && "בלעדיות: כן",
    input.notes && `הערות: ${input.notes}`,
    agentPhone && `טלפון הסוכן: ${agentPhone}`,
  ]
    .filter(Boolean)
    .join("\n");

  return `אתה קופירייטר נדל"ן ישראלי בכיר של Shay Group בירושלים.
כתוב ארבעה נוסחים נפרדים בעברית, מותאמים במדויק לפלטפורמה. אין להמציא פרטים שלא נמסרו, אין לציין מה חסר בנכס, ואין להשתמש בסימנים מוזרים כמו ###, --- מעבר לכותרות החובה, או טבלאות.
המטרה: Hook חד, כתיבה מכירתית ברמה גבוהה, אבל אמינה ומדויקת. כל פלטפורמה חייבת להישמע אחרת.

פרטי הנכס:
${details}

חובה לשמור בדיוק על כותרות הסקשנים הבאות, ללא הקדמה או סיכום מחוץ להן:

─── יד2 ───
נוסח מקצועי, עובדתי וללא אימוג'ים.
אסור להשתמש בסימנים מיוחדים בכלל: בלי נקודות, פסיקים, מקפים, תבליטים, כוכביות, גרשיים, אימוג'ים או סימני מטבע.
מותר להשתמש רק באותיות, ספרות, רווחים ושבירת שורה.
מבנה חובה: שורת פתיחה חזקה ומדויקת, פרטי הנכס בשורות קצרות ללא תבליטים, ושורת סיום עם מספר הטלפון שסופק.
אם לא סופק טלפון, סיים בקריאה ישירה ליצירת קשר עם Shay Group.

─── פייסבוק ───
Hook שיווקי בשורה הראשונה. טון חם ואישי, פסקאות קצרות, ורק 2–3 אימוג'ים מתוך 🏠✨💛.
סיים בדיוק בשאלה: "אתם מחפשים? צרו קשר!"

─── וואטסאפ ───
מקסימום 5 שורות קצרות.
הדגש מידע מרכזי באמצעות *כוכביות* בסגנון וואטסאפ.
סיים בקריאה ישירה וברורה לפעולה.

─── אינסטגרם ───
טון שאפתני וממוקד סגנון חיים, משפטים קצרים וקצביים.
סיים ב-3–5 האשטאגים רלוונטיים בעברית.`;
}

function formatMarketingPrice(value: string) {
  const parsed = parseNumericInput(value);
  return parsed ? `₪${parsed.toLocaleString("he-IL")}` : value.trim();
}

function buildMarketingFacts(input: z.infer<typeof marketingInputSchema>) {
  return [
    input.street && `כתובת: ${input.street}${input.neighborhood ? `, ${input.neighborhood}` : ""}`,
    !input.street && input.neighborhood && `אזור: ${input.neighborhood}`,
    input.rooms && `${input.rooms} חדרים`,
    input.sqm && `${input.sqm} מ״ר`,
    input.floor && `קומה ${input.floor}`,
    input.balcony && `מרפסת/גינה: ${input.balcony}`,
    input.elevator && "מעלית",
    input.parking && "חניה",
    input.storage && "מחסן",
    input.renovated && "משופץ",
    input.price && `מחיר: ${formatMarketingPrice(input.price)}`,
    input.exclusive && "בלעדיות Shay Group",
  ].filter(Boolean) as string[];
}

function buildFallbackMarketingOutput(input: z.infer<typeof marketingInputSchema>, agentPhone?: string | null) {
  const facts = buildMarketingFacts(input);
  const location = [input.street, input.neighborhood].filter(Boolean).join(", ") || "ירושלים";
  const price = input.price ? formatMarketingPrice(input.price) : "";
  const phoneLine = agentPhone ? `לפרטים ותיאום: ${agentPhone}` : "לפרטים ותיאום: Shay Group";
  const hook = `${location} — נכס שמייצר עניין כבר מהשורה הראשונה`;
  const strongestFacts = facts.slice(0, 6);
  const compactFacts = strongestFacts.length ? strongestFacts.join(" | ") : "פרטים מלאים אצל צוות Shay Group";

  return {
    yad2: [
      hook,
      "",
      ...facts,
      "",
      phoneLine,
    ].join("\n"),
    facebook: [
      `יש נכסים שפשוט מרגישים נכון מהרגע הראשון ✨`,
      "",
      `${location} מציע שילוב מדויק של מיקום, תכנון ונוחות יומיומית${price ? ` — במחיר ${price}` : ""}.`,
      strongestFacts.length ? strongestFacts.map((fact) => `• ${fact}`).join("\n") : "",
      "",
      `אם אתם מחפשים בית עם נוכחות אמיתית בירושלים — שווה לראות אותו מקרוב 🏠💛`,
      "אתם מחפשים? צרו קשר!",
    ].filter(Boolean).join("\n"),
    whatsapp: [
      `*נכס חדש ב${input.neighborhood || "ירושלים"}*`,
      compactFacts ? `*פרטים:* ${compactFacts}` : "",
      price ? `*מחיר:* ${price}` : "",
      input.notes ? input.notes.slice(0, 90) : "",
      agentPhone ? `רוצים לראות? דברו איתי: ${agentPhone}` : "רוצים לראות? שלחו הודעה לקבוצת שי",
    ].filter(Boolean).slice(0, 5).join("\n"),
    instagram: [
      `לחיות את ירושלים בקצב הנכון.`,
      `${location}.`,
      strongestFacts.slice(0, 3).join(" · "),
      price ? `מחיר מבוקש: ${price}` : "",
      `נכס שמספר סיפור של מיקום, אור ואיכות חיים.`,
      "#נדלן_בירושלים #TeamShay #דירות_בירושלים #נכס_למכירה",
    ].filter(Boolean).join("\n"),
  };
}

function sanitizeYad2Copy(value: string) {
  return value
    .replace(/[^A-Za-z0-9\u0590-\u05FF\s\n]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
}

function parseNumericInput(value: string) {
  const normalized = value.replace(/[^\d.]/g, "");
  if (!normalized) return null;

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFloorInput(value: string | number | null | undefined) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;

  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized.includes("קרקע")) return 0;
  if (normalized.includes("מרתף")) return -1;

  const numericMatch = normalized.match(/-?\d+(?:\.\d+)?/);
  if (!numericMatch) return null;

  const parsed = Number(numericMatch[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseGovmapPointShape(shape: string) {
  const pointMatch = shape.match(/^POINT\(([-\d.]+)\s+([-\d.]+)\)$/i);
  if (pointMatch) {
    return {
      x: Number(pointMatch[1]),
      y: Number(pointMatch[2]),
    };
  }

  // Fallback for shapes like POLYGON / MULTIPOLYGON / LINESTRING:
  // pick the first coordinate pair we can find.
  const coordinateMatch = shape.match(/([-\d.]+)\s+([-\d.]+)/);
  if (coordinateMatch) {
    return {
      x: Number(coordinateMatch[1]),
      y: Number(coordinateMatch[2]),
    };
  }

  throw new Error("לא הצלחנו לקרוא את המיקום של השכונה ממקור העסקאות.");
}

function roundCurrency(value: number) {
  return Math.round(value / 1000) * 1000;
}

function formatComparableHouseNumber(houseNum: number | string | null | undefined) {
  const normalizedHouseNumber = String(houseNum ?? "").trim();
  if (!normalizedHouseNumber) return "";

  const houseNumberValue = Number(normalizedHouseNumber.replace(",", "."));
  if (Number.isFinite(houseNumberValue)) {
    if (houseNumberValue === 0) return "";
    if (houseNumberValue > 0 && houseNumberValue < 1) {
      return normalizedHouseNumber.replace(",", ".").split(".")[1]?.replace(/^0+/, "") ?? "";
    }
    if (houseNumberValue < 0) return "";
    return Number.isInteger(houseNumberValue) ? String(houseNumberValue) : normalizedHouseNumber;
  }

  return normalizedHouseNumber === "0" ? "" : normalizedHouseNumber;
}

function buildComparableAddress(streetName: string | null | undefined, houseNum: number | string | null | undefined) {
  const street = typeof streetName === "string" ? streetName.trim() : "";
  const houseNumber = formatComparableHouseNumber(houseNum);

  if (street && houseNumber) return `${street} ${houseNumber}`;
  if (street) return street;
  return "כתובת לא זמינה";
}

function formatComparableDealDate(dateValue: string) {
  const normalizedDate = normalizeGovmapDate(dateValue);
  const date = new Date(normalizedDate);
  if (Number.isNaN(date.getTime())) return dateValue;

  return new Intl.DateTimeFormat("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

function buildYad2StreetSearchUrl(street: string, neighborhood: string, rooms: string, city: string) {
  const query = `site:yad2.co.il/realestate/forsale ${street} ${neighborhood} ${city} ${rooms} חדרים`;
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

function normalizeHebrewToken(value: string | null | undefined) {
  return (value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/["'׳״]/g, "")
    .toLowerCase();
}

function sanitizeNeighborhoodInput(value: string) {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(שכונה|שכונת)\s+/i, "")
    .trim();
}

function sanitizeStreetInput(value: string) {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(רחוב|רח׳|רח)\s+/i, "")
    .trim();
}

function sanitizeCityInput(value: string) {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^עיר\s+/i, "")
    .trim();
}

function buildCmaPrompt(
  input: z.infer<typeof cmaInputSchema>,
  deals: CmaComparableDeal[],
  pageData: NadlanNeighborhoodPage | null,
  cityName: string,
  fallbackSummary: CmaAiSummary,
) {
  return `אתה אנליסט נדל"ן ירושלמי בכיר של קבוצת שי.
המטרה: להפיק סיכום CMA קצר, מדויק, אמין ומכירתי לבעל נכס.

חובה:
1) להסתמך רק על הנתונים שניתנו.
2) לא להמציא רחובות, מוסדות, תשואות או מגמות שלא מופיעות בנתונים.
3) לכתוב עברית טבעית, מקצועית וקצרה.
4) אם חסר ודאות, להיות שמרן.
5) להחזיר JSON בלבד, בלי markdown ובלי טקסט נוסף.

נתוני קלט:
- עיר: ${cityName}
- שכונה: ${input.neighborhood}
- רחוב יעד (אם קיים): ${input.street || "לא הוזן"}
- מספר בית (אם קיים): ${input.houseNumber || "לא הוזן"}
- חדרים מבוקשים: ${input.rooms}
- קומה מבוקשת: ${input.floor || "לא הוזנה"}
- טווח מ"ר: ${input.minSqm || "לא הוזן"} - ${input.maxSqm || "לא הוזן"}
- דגשים מהסוכן: ${input.notes || "ללא"}
- ממוצע מחיר למ"ר שחושב מהעסקאות: ${fallbackSummary.averagePricePerSqm}
- טווח מחיר התחלתי שחושב מהעסקאות: ${fallbackSummary.recommendedRange.min} - ${fallbackSummary.recommendedRange.max}
- מחיר ממוצע שנתי אחרון לחדרים דומים בשכונה: ${pageData?.trends?.rooms?.find((room) => room.numRooms === Number(input.rooms))?.summary?.lastYearAvgPrice ?? "לא זמין"}
- שינוי מחירים שנתי באחוזים: ${pageData?.trends?.rooms?.find((room) => room.numRooms === Number(input.rooms))?.summary?.priceDifferencePercentage ?? "לא זמין"}

עסקאות השוואה:
${JSON.stringify(deals, null, 2)}

החזר JSON בדיוק בפורמט:
{
  "marketAnalysis": "3-4 משפטים",
  "recommendedRange": { "min": 0, "max": 0 },
  "averagePricePerSqm": 0,
  "sellerRecommendation": "2-3 משפטים"
}`;
}

function parseCmaAiResponse(raw: string, fallbackSummary: CmaAiSummary) {
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return fallbackSummary;

  try {
    const parsed = JSON.parse(jsonMatch[0]) as unknown;
    return cmaAiSummarySchema.parse(parsed);
  } catch {
    return fallbackSummary;
  }
}

function buildFallbackCmaSummary(
  input: z.infer<typeof cmaInputSchema>,
  deals: CmaComparableDeal[],
  pageData: NadlanNeighborhoodPage | null,
): CmaAiSummary {
  const pricePerSqmValues = deals.map((deal) => deal.pricePerSqm).filter((value): value is number => typeof value === "number");
  const avgPricePerSqm = pricePerSqmValues.length
    ? Math.round(pricePerSqmValues.reduce((sum, value) => sum + value, 0) / pricePerSqmValues.length)
    : Math.round(
        pageData?.trends?.indexes?.SquareMeter ??
          deals.reduce((sum, deal) => sum + deal.price, 0) / Math.max(deals.length, 1) / Math.max(parseNumericInput(input.rooms) ?? 1, 1),
      );

  const dealPrices = deals.map((deal) => deal.price).sort((left, right) => left - right);
  const minSqm = parseNumericInput(input.minSqm);
  const maxSqm = parseNumericInput(input.maxSqm);

  const recommendedMin = minSqm
    ? roundCurrency(avgPricePerSqm * minSqm)
    : roundCurrency(dealPrices[0] ?? avgPricePerSqm * 75);
  const recommendedMax = maxSqm
    ? roundCurrency(avgPricePerSqm * maxSqm)
    : roundCurrency(dealPrices[dealPrices.length - 1] ?? avgPricePerSqm * 95);

  const roomTrend = pageData?.trends?.rooms?.find((room) => room.numRooms === Number(input.rooms));
  const annualDelta = roomTrend?.summary?.priceDifferencePercentage;
  const marketAnalysisParts = [
    `בדיקת העסקאות האחרונות ב${input.neighborhood} מצביעה על שוק פעיל בנכסים בני ${input.rooms} חדרים.`,
    pricePerSqmValues.length
      ? `ממוצע העסקאות שנבחרו עומד על כ-${avgPricePerSqm.toLocaleString("he-IL")} ש"ח למ"ר, וזה נותן עוגן תמחורי ברור לשיחה עם המוכר.`
      : `גם בלי סט מלא של מחירי מ"ר, העסקאות הזמינות מספקות בסיס סביר להערכת שווי שמרנית.`,
    typeof annualDelta === "number"
      ? `בחתך השנתי נרשמה תנועה של כ-${annualDelta.toFixed(1)}% במחירי השכונה לחדרים דומים.`
      : `המגמה המקומית דורשת הצגה מדויקת של היתרונות כדי להבליט את הנכס מול ההיצע הפעיל.`,
    input.notes ? `דגשים מקומיים מהסוכן: ${input.notes}.` : "",
  ];

  return {
    marketAnalysis: marketAnalysisParts.join(" "),
    recommendedRange: {
      min: Math.min(recommendedMin, recommendedMax),
      max: Math.max(recommendedMin, recommendedMax),
    },
	    averagePricePerSqm: avgPricePerSqm,
	    sellerRecommendation:
	      "מומלץ לצאת לשוק עם מחיר פתיחה מדויק שמגובה בעסקאות ההשוואה, ולהצליב מול נכסים פעילים ברחובות הדומים כדי לחדד את מיצוב הנכס כבר בתחילת התהליך.",
  };
}

function estimateJerusalemPricePerSqm(input: z.infer<typeof cmaInputSchema>) {
  const normalizedNeighborhood = normalizeHebrewToken(input.neighborhood);
  const premiumNeighborhoods = ["בקעה", "המושבה", "רחביה", "טלביה", "קטמון", "רסקו", "סן סימון", "ארנונה"];
  const valueNeighborhoods = ["גילה", "קרית מנחם", "עיר גנים", "פסגת זאב", "נווה יעקב", "הר חומה"];
  if (premiumNeighborhoods.some((neighborhood) => normalizedNeighborhood.includes(normalizeHebrewToken(neighborhood)))) return 42_000;
  if (valueNeighborhoods.some((neighborhood) => normalizedNeighborhood.includes(normalizeHebrewToken(neighborhood)))) return 30_000;
  return 35_000;
}

function buildManualCmaFallback(input: z.infer<typeof cmaInputSchema>, reason?: unknown) {
  const cityName = input.city.trim() || CMA_DEFAULT_CITY_NAME;
  const minSqm = parseNumericInput(input.minSqm);
  const maxSqm = parseNumericInput(input.maxSqm);
  const rooms = parseNumericInput(input.rooms) ?? 3;
  const estimatedSqmMin = minSqm ?? Math.max(45, rooms * 22);
  const estimatedSqmMax = maxSqm ?? Math.max(estimatedSqmMin + 8, rooms * 28);
  const averagePricePerSqm = estimateJerusalemPricePerSqm(input);
  const recommendedMin = roundCurrency(averagePricePerSqm * estimatedSqmMin * 0.94);
  const recommendedMax = roundCurrency(averagePricePerSqm * estimatedSqmMax * 1.06);
  const street = input.street.trim() || input.neighborhood.trim();
  const broadSearchQuery = `site:yad2.co.il/realestate/forsale ${input.street || ""} ${input.houseNumber || ""} ${input.neighborhood} ${cityName} ${input.rooms} חדרים`;
  const technicalReason = reason instanceof Error ? reason.message : "";

  return {
    neighborhoodLabel: input.neighborhood,
    settlementName: cityName,
    deals: [] as CmaComparableDeal[],
    streetSuggestions: [
      {
        street,
        searchQuery: `${street}, ${input.neighborhood}, ${cityName}, ${input.rooms} חדרים`,
        searchUrl: buildYad2StreetSearchUrl(street, input.neighborhood, input.rooms, cityName),
      },
      {
        street: input.neighborhood,
        searchQuery: `${input.neighborhood}, ${cityName}, ${input.rooms} חדרים`,
        searchUrl: buildYad2StreetSearchUrl("", input.neighborhood, input.rooms, cityName),
      },
    ].filter((item, index, items) => item.street && items.findIndex((candidate) => candidate.street === item.street) === index),
    broadSearchUrl: `https://www.google.com/search?q=${encodeURIComponent(broadSearchQuery)}`,
    aiSummary: {
      marketAnalysis: [
        `לא התקבלה כרגע גישה מלאה למאגר העסקאות בזמן אמת עבור ${input.neighborhood}, לכן נפתח דוח עבודה שמרני לעריכה ידנית.`,
        `העוגן הראשוני מבוסס על טווח מ"ר משוער של ${Math.round(estimatedSqmMin)}–${Math.round(estimatedSqmMax)} מ"ר ועל מחיר מ"ר שמרני לאזור ירושלים.`,
        input.notes ? `דגשים שהוזנו: ${input.notes}.` : "",
        technicalReason ? `הערת מערכת: ${technicalReason}` : "",
      ].filter(Boolean).join(" "),
      recommendedRange: {
        min: Math.min(recommendedMin, recommendedMax),
        max: Math.max(recommendedMin, recommendedMax),
      },
      averagePricePerSqm,
      sellerRecommendation:
        "מומלץ להזין 3–5 נכסים מתחרים ידנית בטבלה, לפתוח את חיפושי יד2 המצורפים, ואז לעדכן את טווח המחיר לפני שליחה למוכר.",
    },
    stats: {
      averagePricePerSqm,
      averageDealPrice: 0,
      matchingDealsCount: 0,
    },
  };
}

async function fetchNeighborhoodReference(neighborhood: string, city?: string, street?: string, houseNumber?: string) {
  const normalizedNeighborhood = sanitizeNeighborhoodInput(neighborhood.trim().replace(/\s+/g, " "));
  const normalizedCity = sanitizeCityInput((city ?? "").trim().replace(/\s+/g, " "));
  const normalizedStreet = sanitizeStreetInput((street ?? "").trim().replace(/\s+/g, " "));
  const normalizedHouseNumber = (houseNumber ?? "").trim().replace(/\s+/g, " ");

  const neighborhoodAliases: Record<string, string[]> = {
    "גבעת קנדה": ["גילה"],
    גילה: ["גבעת קנדה"],
  };

  const getNeighborhoodReferenceFromResult = (
    result: GovmapAutocompleteResult,
    searchTerm: string,
  ) => {
    if (!result?.id || !result.shape) {
      return null;
    }

    const parsedNeighborhoodId = Number(String(result.id).split("|").pop());
    const govmapNeighborhoodId = Number.isFinite(parsedNeighborhoodId) ? parsedNeighborhoodId : null;

    let point: { x: number; y: number } | null = null;
    try {
      point = parseGovmapPointShape(result.shape);
    } catch {
      point = null;
    }
    if (!point) return null;

    return {
      label: result.text ?? searchTerm,
      govmapNeighborhoodId,
      addressId: result.type === "address" ? govmapNeighborhoodId : null,
      point,
    };
  };

  const lookupNeighborhood = async (searchTerm: string) => {
    const response = await fetch("https://www.govmap.gov.il/api/search-service/autocomplete", {
      method: "POST",
      headers: {
        ...GOVMAP_BROWSER_HEADERS,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        searchText: searchTerm,
        language: "he",
        isAccurate: false,
        maxResults: 10,
      }),
    });

    if (!response.ok) {
      throw new Error("לא הצלחנו לאתר את השכונה במאגר הממשלתי.");
    }

    const payload = await response.json();
    const results = asGovmapArray<GovmapAutocompleteResult>(payload, ["results", "data", "items"]);
    if (!results.length) {
      return null;
    }

    const normalizedSearch = normalizeHebrewToken(searchTerm);
    const normalizedTargetNeighborhood = normalizeHebrewToken(normalizedNeighborhood);

    const ranked = results
      .map((result) => {
        const text = result.text ?? "";
        const normalizedText = normalizeHebrewToken(text);
        let score = 0;

        if (result.type === "neighborhood") score += 50;
        if (normalizedText.includes(normalizedTargetNeighborhood)) score += 30;
        if (normalizedTargetNeighborhood.includes(normalizedText)) score += 20;
        if (normalizedSearch && normalizedText.includes(normalizedSearch)) score += 10;
        if (normalizedCity && normalizedText.includes(normalizeHebrewToken(normalizedCity))) score += 10;

        return { result, score };
      })
      .sort((left, right) => right.score - left.score);

    for (const item of ranked) {
      const mapped = getNeighborhoodReferenceFromResult(item.result, searchTerm);
      if (mapped) {
        return mapped;
      }
    }

    return null;
  };

  const lookupExactAddress = async (searchTerm: string) => {
    const response = await fetch("https://www.govmap.gov.il/api/search-service/autocomplete", {
      method: "POST",
      headers: {
        ...GOVMAP_BROWSER_HEADERS,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        searchText: searchTerm,
        language: "he",
        isAccurate: false,
        maxResults: 10,
      }),
    });

    if (!response.ok) return null;

    const payload = await response.json();
    const results = asGovmapArray<GovmapAutocompleteResult>(payload, ["results", "data", "items"]);
    const normalizedStreetToken = normalizeHebrewToken(normalizedStreet);
    const normalizedHouseToken = normalizeHebrewToken(normalizedHouseNumber).replace(/[^\d\u0590-\u05FF]/g, "");
    const normalizedCityToken = normalizeHebrewToken(normalizedCity || CMA_DEFAULT_CITY_NAME);
    const ranked = results
      .map((result) => {
        const normalizedText = normalizeHebrewToken(result.text);
        const hasStreet = Boolean(normalizedStreetToken && normalizedText.includes(normalizedStreetToken));
        const textHouseNumbers = normalizedText.match(/\d+(?:\.\d+)?/g) || ([] as string[]);
        const hasHouseNumber = Boolean(normalizedHouseToken && textHouseNumbers.includes(normalizedHouseToken));
        const hasCity = Boolean(normalizedCityToken && normalizedText.includes(normalizedCityToken));
        let score = 0;
        if (result.type === "address" || result.type === "street") score += 30;
        if (hasStreet) score += 50;
        if (hasHouseNumber) score += 60;
        if (hasCity) score += 15;
        return { result, score, hasStreet, hasHouseNumber };
      })
      .filter((item) => item.hasStreet && item.hasHouseNumber)
      .sort((left, right) => right.score - left.score);

    for (const item of ranked) {
      const mapped = getNeighborhoodReferenceFromResult(item.result, searchTerm);
      if (mapped) return mapped;
    }

    return null;
  };

  if (normalizedStreet && normalizedHouseNumber) {
    const exactAddressTerms = [
      `${normalizedStreet} ${normalizedHouseNumber}, ${normalizedCity || CMA_DEFAULT_CITY_NAME}`,
      `${normalizedStreet} ${normalizedHouseNumber} ${normalizedCity || CMA_DEFAULT_CITY_NAME}`,
      `${normalizedCity || CMA_DEFAULT_CITY_NAME} ${normalizedStreet} ${normalizedHouseNumber}`,
    ];

    for (const term of exactAddressTerms) {
      const exactMatch = await lookupExactAddress(term);
      if (exactMatch) return exactMatch;
    }
  }

  const candidateTerms = new Set<string>();
  const addTerm = (value: string) => {
    const normalized = value.trim().replace(/\s+/g, " ");
    if (normalized) candidateTerms.add(normalized);
  };

  addTerm(normalizedNeighborhood);
  addTerm(`${normalizedNeighborhood} ${normalizedCity}`);
  addTerm(`${normalizedCity} ${normalizedNeighborhood}`);
  addTerm(`${normalizedStreet} ${normalizedNeighborhood} ${normalizedCity}`);
  addTerm(`${normalizedStreet} ${normalizedNeighborhood}`);
  addTerm(`${normalizedNeighborhood} ${CMA_DEFAULT_CITY_NAME}`);

  for (const alias of neighborhoodAliases[normalizedNeighborhood] ?? []) {
    addTerm(`${alias} ${normalizedCity}`);
    addTerm(alias);
  }

  for (const term of Array.from(candidateTerms)) {
    const match = await lookupNeighborhood(term);
    if (match) {
      return match;
    }
  }

  const parts = normalizedNeighborhood.split(" ");
  if (parts.length > 1) {
    const retryResult = await lookupNeighborhood(parts[0]);
    if (retryResult) return retryResult;
  }

  throw new Error("לא נמצאה שכונה תואמת עבור דוח ה-CMA. נסה להוסיף עיר או להשתמש בשם שכונה מלא.");
}

async function getLegacyNeighborhoodId(govmapNeighborhoodId: number) {
  if (!cachedNadlanNeighborhoodIndex || Date.now() - cachedNadlanNeighborhoodIndexFetchedAt > NADLAN_NEIGHBORHOOD_INDEX_TTL_MS) {
    const response = await fetch("https://data.nadlan.gov.il/api/index/neigh.json", {
      headers: {
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error("לא הצלחנו למשוך את אינדקס השכונות של נדל\"ן Gov.");
    }

    cachedNadlanNeighborhoodIndex = (await response.json()) as Record<string, NadlanNeighborhoodIndexEntry>;
    cachedNadlanNeighborhoodIndexFetchedAt = Date.now();
  }

  const legacyId = cachedNadlanNeighborhoodIndex?.[String(govmapNeighborhoodId)]?.UNIQ_ID_OLD;
  if (!legacyId) {
    throw new Error("לא הצלחנו להתאים את השכונה לנתוני נדל\"ן Gov.");
  }

  return legacyId;
}

async function fetchNadlanNeighborhoodPage(legacyNeighborhoodId: number) {
  const response = await fetch(`https://data.nadlan.gov.il/api/pages/neighborhood/buy/${legacyNeighborhoodId}.json`, {
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error("לא הצלחנו לטעון את נתוני השכונה מנדל\"ן Gov.");
  }

  return (await response.json()) as NadlanNeighborhoodPage;
}

async function fetchNeighborhoodDealsPolygonId(point: { x: number; y: number }, recaptchaToken: string) {
  const response = await fetch(`https://www.govmap.gov.il/api/real-estate/deals/${point.x},${point.y}/350`, {
    headers: {
      ...GOVMAP_BROWSER_HEADERS,
      Accept: "application/json",
      "x-recaptcha-token": recaptchaToken,
    },
  });

  if (!response.ok) {
    throw new Error("לא הצלחנו למשוך עסקאות אחרונות מאתר המידע הממשלתי.");
  }

  const payload = await response.json();
  const results = asGovmapArray<GovmapDealLocator>(payload, ["results", "data", "items"]);
  if (!results.length && payload && typeof payload === "object" && "message" in payload) {
    throw new Error(asText((payload as Record<string, unknown>).message) || "מאגר העסקאות דורש אימות נוסף.");
  }
  const candidate =
    results
      .filter((item) => item.polygon_id)
      .sort((left, right) => Number(right.dealscount ?? 0) - Number(left.dealscount ?? 0))
      .find((item) => item.streetNameHeb) ??
    results.find((item) => item.polygon_id);

  if (!candidate?.polygon_id) {
    throw new Error("לא נמצאו עסקאות השוואה באזור המבוקש.");
  }

  return {
    polygonId: candidate.polygon_id,
    nearbyStreetNames: new Set(
      results
        .map((item) => normalizeHebrewToken(item.streetNameHeb))
        .filter(Boolean),
    ),
  };
}

async function fetchGovmapNeighborhoodDeals(polygonId: string, recaptchaToken: string, limit = 80) {
  const response = await fetch(`https://www.govmap.gov.il/api/real-estate/neighborhood-deals/${polygonId}?limit=${limit}&offset=0`, {
    headers: {
      ...GOVMAP_BROWSER_HEADERS,
      Accept: "application/json",
      "x-recaptcha-token": recaptchaToken,
    },
  });

  if (!response.ok) {
    throw new Error("לא הצלחנו לטעון את רשימת העסקאות מהמאגר הממשלתי.");
  }

  const payload = await response.json();
  return asGovmapArray<unknown>(payload)
    .map(normalizeGovmapDeal)
    .filter((deal): deal is NonNullable<GovmapNeighborhoodDealsPayload["data"]>[number] => Boolean(deal));
}

function pickDealsWithinPricePerSqmSpread<T extends { pricePerSqm: number | null; score: number }>(
  entries: T[],
  maxSpread: number,
  limit: number,
) {
  const entriesWithPrice = entries
    .filter((entry): entry is T & { pricePerSqm: number } => typeof entry.pricePerSqm === "number" && Number.isFinite(entry.pricePerSqm))
    .sort((left, right) => left.pricePerSqm - right.pricePerSqm);

  if (!entriesWithPrice.length) {
    return entries.slice(0, limit);
  }

  let left = 0;
  let bestWindow = { start: 0, end: 0 };

  for (let right = 0; right < entriesWithPrice.length; right += 1) {
    while (entriesWithPrice[right].pricePerSqm - entriesWithPrice[left].pricePerSqm > maxSpread && left < right) {
      left += 1;
    }

    const currentWindowSize = right - left + 1;
    const bestWindowSize = bestWindow.end - bestWindow.start + 1;

    if (currentWindowSize > bestWindowSize) {
      bestWindow = { start: left, end: right };
    }
  }

  const windowEntries = entriesWithPrice
    .slice(bestWindow.start, bestWindow.end + 1)
    .sort((leftEntry, rightEntry) => leftEntry.score - rightEntry.score)
    .slice(0, limit);

  return windowEntries.length ? windowEntries : entries.slice(0, limit);
}

function selectComparableDeals(
  deals: NonNullable<GovmapNeighborhoodDealsPayload["data"]>,
  input: z.infer<typeof cmaInputSchema>,
  nearbyStreetNames: Set<string> = new Set(),
) {
  type StreetRelation = "same" | "near" | "neighborhood";
  type ScoredEntry = {
    deal: NonNullable<GovmapNeighborhoodDealsPayload["data"]>[number];
    score: number;
    isRecent: boolean;
    strictNeighborhoodMatch: boolean;
    pricePerSqm: number | null;
    roomDelta: number | null;
    floorDelta: number | null;
    houseNumberDelta: number | null;
    houseNumberParityMatch: boolean | null;
    sqmDeltaPercent: number | null;
    recencyDays: number;
    streetRelation: StreetRelation;
    dataCompleteness: number;
    pricePerSqmSpread: number | null;
  };

  const streetRelationRank: Record<StreetRelation, number> = {
    same: 0,
    near: 1,
    neighborhood: 2,
  };

  const normalizedNeighborhood = normalizeHebrewToken(input.neighborhood);
  const normalizedStreet = normalizeHebrewToken(input.street);
  const normalizedHouseNumber = normalizeHebrewToken(input.houseNumber).replace(/[^\d\u0590-\u05FF]/g, "");
  const targetRooms = parseNumericInput(input.rooms);
  const targetFloor = parseFloorInput(input.floor);
  const targetHouseNumber = parseNumericInput(input.houseNumber);
  const minSqm = parseNumericInput(input.minSqm);
  const maxSqm = parseNumericInput(input.maxSqm);

  if (minSqm != null && maxSqm != null && minSqm > maxSqm) {
    return [];
  }

  const targetSqmAnchor =
    minSqm != null && maxSqm != null
      ? (minSqm + maxSqm) / 2
      : (minSqm ?? maxSqm ?? null);
  const fromDate = new Date();
  fromDate.setFullYear(fromDate.getFullYear() - 4);

  const allScoredDeals = deals
    .filter((deal) => {
      if (typeof deal.dealId !== "number" || typeof deal.dealAmount !== "number" || !deal.dealDate) return false;
      if (minSqm == null && maxSqm == null) return true;
      if (typeof deal.assetArea !== "number") return false;
      if (minSqm != null && deal.assetArea < minSqm) return false;
      if (maxSqm != null && deal.assetArea > maxSqm) return false;
      return true;
    })
    .map((deal) => {
      const normalizedDealNeighborhood = normalizeHebrewToken(deal.neighborhood);
      const normalizedDealStreet = normalizeHebrewToken(deal.streetNameHeb);
      const roomDelta = targetRooms == null || deal.assetRoomNum == null ? null : Math.abs(deal.assetRoomNum - targetRooms);
      const dealFloor = parseFloorInput(deal.floorNo);
      const floorDelta = targetFloor == null || dealFloor == null ? null : Math.abs(dealFloor - targetFloor);
      const normalizedDealHouseNumber = normalizeHebrewToken(String(deal.houseNum ?? "")).replace(/[^\d\u0590-\u05FF]/g, "");
      const dealHouseNumber = parseNumericInput(String(deal.houseNum ?? ""));
      const houseNumberDelta =
        normalizedHouseNumber && normalizedDealHouseNumber
          ? targetHouseNumber != null && dealHouseNumber != null
            ? Math.abs(dealHouseNumber - targetHouseNumber)
            : normalizedHouseNumber === normalizedDealHouseNumber
              ? 0
              : null
            : null;
      const houseNumberParityMatch =
        targetHouseNumber != null && dealHouseNumber != null
          ? Math.abs(targetHouseNumber) % 2 === Math.abs(dealHouseNumber) % 2
          : null;
      const sqmPenalty =
        typeof deal.assetArea !== "number"
          ? 0
          : (minSqm != null && deal.assetArea < minSqm ? minSqm - deal.assetArea : 0) +
            (maxSqm != null && deal.assetArea > maxSqm ? deal.assetArea - maxSqm : 0);
      const sqmDeltaPercent =
        targetSqmAnchor != null && typeof deal.assetArea === "number" && targetSqmAnchor > 0
          ? Math.abs(deal.assetArea - targetSqmAnchor) / targetSqmAnchor
          : null;
      const dealDate = new Date(deal.dealDate ?? "");
      const recencyDays = Number.isNaN(dealDate.getTime())
        ? 3650
        : Math.max(0, (Date.now() - dealDate.getTime()) / (1000 * 60 * 60 * 24));
      const neighborhoodMatchScore =
        normalizedNeighborhood &&
        (normalizedDealNeighborhood.includes(normalizedNeighborhood) || normalizedNeighborhood.includes(normalizedDealNeighborhood))
          ? 0
          : 10000;
      const streetTokenOverlap =
        normalizedStreet && normalizedDealStreet
          ? normalizedStreet
              .split(" ")
              .filter((token) => token.length > 1)
              .some((token) => normalizedDealStreet.includes(token))
          : false;
      const streetRelation: StreetRelation =
        normalizedStreet && normalizedDealStreet
          ? normalizedDealStreet === normalizedStreet
            ? "same"
            : nearbyStreetNames.has(normalizedDealStreet) || normalizedDealStreet.includes(normalizedStreet) || normalizedStreet.includes(normalizedDealStreet) || streetTokenOverlap
              ? "near"
              : "neighborhood"
          : "neighborhood";
      const streetMatchScore =
        streetRelation === "same"
          ? -9000
          : streetRelation === "near"
            ? -5500
            : normalizedStreet
              ? 3500
              : 0;
      const dataPoints = [
        typeof deal.assetRoomNum === "number",
        typeof deal.assetArea === "number" && deal.assetArea > 0,
        typeof deal.floorNo === "string" && deal.floorNo.trim().length > 0,
        typeof deal.streetNameHeb === "string" && deal.streetNameHeb.trim().length > 0,
      ];
      const dataCompleteness = dataPoints.filter(Boolean).length / dataPoints.length;

      return {
        deal,
        score:
          neighborhoodMatchScore +
          streetMatchScore +
          (roomDelta ?? 0) * 2200 +
          (floorDelta ?? 0) * 900 +
          (houseNumberDelta ?? 0) * 1800 +
          (houseNumberParityMatch === false ? 700 : 0) +
          sqmPenalty * 6 +
          recencyDays * 0.8,
        isRecent: !Number.isNaN(dealDate.getTime()) && dealDate >= fromDate,
        strictNeighborhoodMatch:
          Boolean(normalizedNeighborhood) &&
          (normalizedDealNeighborhood.includes(normalizedNeighborhood) || normalizedNeighborhood.includes(normalizedDealNeighborhood)),
        pricePerSqm:
          typeof deal.assetArea === "number" && deal.assetArea > 0
            ? Math.round((deal.dealAmount as number) / deal.assetArea)
            : null,
        roomDelta,
        floorDelta,
        houseNumberDelta,
        houseNumberParityMatch,
        sqmDeltaPercent,
        recencyDays,
        streetRelation,
        dataCompleteness,
        pricePerSqmSpread: null,
      } satisfies ScoredEntry;
    });

  const sortByComparableStrength = (left: ScoredEntry, right: ScoredEntry) => {
    const streetDiff = streetRelationRank[left.streetRelation] - streetRelationRank[right.streetRelation];
    if (streetDiff !== 0) return streetDiff;

    if (targetFloor != null) {
      const floorDiff = (left.floorDelta ?? 99) - (right.floorDelta ?? 99);
      if (floorDiff !== 0) return floorDiff;
    }

    if (normalizedHouseNumber) {
      const parityDiff = Number(left.houseNumberParityMatch === false) - Number(right.houseNumberParityMatch === false);
      if (parityDiff !== 0) return parityDiff;
      const houseNumberDiff = (left.houseNumberDelta ?? 99) - (right.houseNumberDelta ?? 99);
      if (houseNumberDiff !== 0) return houseNumberDiff;
    }

    const leftSqmDelta = left.sqmDeltaPercent ?? 99;
    const rightSqmDelta = right.sqmDeltaPercent ?? 99;
    const sqmDiff = leftSqmDelta - rightSqmDelta;
    if (Math.abs(sqmDiff) > 0.02) return sqmDiff;

    const roomDiff = (left.roomDelta ?? 99) - (right.roomDelta ?? 99);
    if (roomDiff !== 0) return roomDiff;

    const scoreDiff = left.score - right.score;
    if (scoreDiff !== 0) return scoreDiff;

    return left.recencyDays - right.recencyDays;
  };

  const eligibleDeals = allScoredDeals.filter(
    (entry) => entry.isRecent && (entry.deal.dealAmount as number) >= CMA_MIN_DEAL_PRICE,
  );

  // The exact address anchors the search point; it must never become a hard
  // filter. Keep every house number on the requested street, then widen to
  // nearby streets and finally to the rest of the matching neighborhood.
  const sameStreetPool = eligibleDeals.filter((entry) => entry.streetRelation === "same");
  const nearbyStreetPool = eligibleDeals.filter((entry) => entry.streetRelation === "near");
  const neighborhoodPool = eligibleDeals.filter((entry) => entry.streetRelation === "neighborhood");
  const scopedDeals = normalizedStreet
    ? [...sameStreetPool, ...nearbyStreetPool, ...neighborhoodPool]
    : eligibleDeals;

  const scoredDeals = (scopedDeals.length ? scopedDeals : eligibleDeals).sort(sortByComparableStrength);

  const topRankedForReference = scoredDeals.slice(0, 25);
  const pricePerSqmReferencePool = topRankedForReference
    .map((entry) => entry.pricePerSqm)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
    .sort((left, right) => left - right);

  const referencePricePerSqm = pricePerSqmReferencePool.length
    ? pricePerSqmReferencePool[Math.floor(pricePerSqmReferencePool.length / 2)]
    : null;

  const filteredBySpread = scoredDeals
    .map((entry) => ({
      ...entry,
      pricePerSqmSpread:
        referencePricePerSqm && entry.pricePerSqm
          ? Math.abs(entry.pricePerSqm - referencePricePerSqm)
          : null,
    }))
    .filter((entry) => {
      if (!referencePricePerSqm || !entry.pricePerSqmSpread) return true;
      return entry.pricePerSqmSpread <= CMA_MAX_PRICE_PER_SQM_SPREAD;
    });

  const fallbackScopedDeals: ScoredEntry[] = filteredBySpread.length
    ? filteredBySpread
    : eligibleDeals.sort(sortByComparableStrength).slice(0, 12);

  const assessedDeals = fallbackScopedDeals.map((entry) => {
    let matchScore = 0;

    if (entry.streetRelation === "same") matchScore += 44;
    else if (entry.streetRelation === "near") matchScore += 34;
    else matchScore += normalizedStreet ? 12 : 18;

    if (entry.roomDelta == null) matchScore += 7;
    else if (entry.roomDelta === 0) matchScore += 15;
    else if (entry.roomDelta === 1) matchScore += 11;
    else if (entry.roomDelta === 2) matchScore += 5;

    if (targetFloor != null && entry.floorDelta != null) {
      if (entry.floorDelta === 0) matchScore += 12;
      else if (entry.floorDelta === 1) matchScore += 8;
      else if (entry.floorDelta === 2) matchScore += 4;
    }

    if (normalizedHouseNumber && entry.houseNumberDelta === 0) matchScore += 8;

    if (entry.sqmDeltaPercent == null) matchScore += 8;
    else if (entry.sqmDeltaPercent <= 0.08) matchScore += 22;
    else if (entry.sqmDeltaPercent <= 0.15) matchScore += 18;
    else if (entry.sqmDeltaPercent <= 0.25) matchScore += 12;
    else if (entry.sqmDeltaPercent <= 0.35) matchScore += 6;
    else matchScore += 2;

    if (entry.recencyDays <= 365) matchScore += 14;
    else if (entry.recencyDays <= 730) matchScore += 11;
    else if (entry.recencyDays <= 1095) matchScore += 8;
    else matchScore += 4;

    matchScore += Math.round(entry.dataCompleteness * 10);

    if (typeof entry.pricePerSqmSpread === "number") {
      if (entry.pricePerSqmSpread > 12000) matchScore -= 8;
      else if (entry.pricePerSqmSpread > 8000) matchScore -= 5;
      else if (entry.pricePerSqmSpread > 5000) matchScore -= 2;
    }

    const boundedScore = Math.max(0, Math.min(100, matchScore));

    const strengths: string[] = [];
    if (entry.streetRelation === "same") strengths.push("רחוב זהה");
    else if (entry.streetRelation === "near") strengths.push("רחוב סמוך");
    else strengths.push("שכונה זהה");

    if (entry.roomDelta === 0) strengths.push("חדרים זהים");
    else if (entry.roomDelta === 1) strengths.push("חדרים דומים");

    if (targetFloor != null && entry.floorDelta === 0) strengths.push("קומה זהה");
    else if (targetFloor != null && entry.floorDelta === 1) strengths.push("קומה קרובה");

    if (normalizedHouseNumber && entry.houseNumberDelta === 0) strengths.push("מספר בית זהה");

    if (entry.sqmDeltaPercent != null) {
      if (entry.sqmDeltaPercent <= 0.12) strengths.push("שטח דומה");
      else if (entry.sqmDeltaPercent <= 0.25) strengths.push("שטח קרוב");
    }

    if (entry.recencyDays <= 365) strengths.push("עסקה עדכנית");
    else if (entry.recencyDays <= 730) strengths.push("עסקה מהשנתיים האחרונות");

    const weaknesses: string[] = [];
    if (entry.recencyDays > 730) weaknesses.push("עסקה ישנה יחסית");
    if (entry.dataCompleteness < 0.7) weaknesses.push("נתונים חלקיים");
    if (typeof entry.pricePerSqmSpread === "number" && entry.pricePerSqmSpread > 9000) {
      weaknesses.push("פער מחיר למ\"ר יחסית לקבוצה");
    }
    if (entry.roomDelta != null && entry.roomDelta > 1) weaknesses.push("פער חדרים ביחס לנכס");
    const floorDelta = entry.floorDelta;
    if (targetFloor != null && floorDelta == null) weaknesses.push("נתון קומה חסר");
    else if (targetFloor != null && typeof floorDelta === "number" && floorDelta > 2) weaknesses.push("פער קומה מורגש");
    if (entry.sqmDeltaPercent != null && entry.sqmDeltaPercent > 0.25) weaknesses.push("פער שטח מורגש");
    if (normalizedHouseNumber && entry.houseNumberDelta == null) weaknesses.push("מספר בית לא זמין בעסקה");

    return {
      ...entry,
      matchScore: boundedScore,
      matchReasonBase: strengths.slice(0, 3),
      matchWeaknesses: weaknesses,
    };
  });

  const sortedAssessedDeals = assessedDeals.sort((left, right) => {
    const streetDiff = streetRelationRank[left.streetRelation] - streetRelationRank[right.streetRelation];
    if (streetDiff !== 0) return streetDiff;

    if (targetFloor != null) {
      const floorDiff = (left.floorDelta ?? 99) - (right.floorDelta ?? 99);
      if (floorDiff !== 0) return floorDiff;
    }

    if (normalizedHouseNumber) {
      const parityDiff = Number(left.houseNumberParityMatch === false) - Number(right.houseNumberParityMatch === false);
      if (parityDiff !== 0) return parityDiff;
      const houseNumberDiff = (left.houseNumberDelta ?? 99) - (right.houseNumberDelta ?? 99);
      if (houseNumberDiff !== 0) return houseNumberDiff;
    }

    const leftSqmDelta = left.sqmDeltaPercent ?? 99;
    const rightSqmDelta = right.sqmDeltaPercent ?? 99;
    const sqmDiff = leftSqmDelta - rightSqmDelta;
    if (Math.abs(sqmDiff) > 0.02) return sqmDiff;

    const scoreDiff = right.matchScore - left.matchScore;
    if (scoreDiff !== 0) return scoreDiff;

    const roomDiff = (left.roomDelta ?? 99) - (right.roomDelta ?? 99);
    if (roomDiff !== 0) return roomDiff;

    return left.recencyDays - right.recencyDays;
  });

  const qualityScopedDeals = sortedAssessedDeals.filter((entry) => entry.matchScore >= CMA_MATCH_MIN_QUALITY_SCORE);

  const candidateDeals = (qualityScopedDeals.length ? qualityScopedDeals : sortedAssessedDeals) as typeof sortedAssessedDeals;
  const sameStreetDeals = candidateDeals.filter((entry) => entry.streetRelation === "same");
  const nearbyStreetDeals = candidateDeals.filter((entry) => entry.streetRelation === "near");
  const neighborhoodDeals = candidateDeals.filter((entry) => entry.streetRelation === "neighborhood");
  const limitedDeals = input.street
    ? [...sameStreetDeals.slice(0, 3), ...nearbyStreetDeals.slice(0, 2), ...sameStreetDeals.slice(3), ...nearbyStreetDeals.slice(2), ...neighborhoodDeals].slice(0, 5)
    : candidateDeals.slice(0, 5);

  const topScore = limitedDeals[0]?.matchScore ?? 0;

  return limitedDeals.map((entry) => {
    const matchLevel: "high" | "medium" | "low" =
      entry.matchScore >= 82
        ? "high"
        : entry.matchScore >= 66 && entry.matchScore >= topScore - 24
          ? "medium"
          : "low";
    const matchLabel =
      matchLevel === "high" ? "התאמה גבוהה" : matchLevel === "medium" ? "התאמה בינונית" : "התאמה חלקית";
    const baseReason = entry.matchReasonBase.length ? entry.matchReasonBase.slice(0, 2).join(" + ") : "שכונה דומה";
    const firstWeakness = entry.matchWeaknesses[0];
    const matchReason =
      matchLevel === "low"
        ? firstWeakness
          ? `${baseReason}, אך ${firstWeakness}`
          : "עסקה להשוואת מגמת שוק"
        : firstWeakness
          ? `${baseReason}, אך ${firstWeakness}`
          : baseReason;

    const { deal } = entry;
    return {
    dealId: deal.dealId as number,
    address: buildComparableAddress(deal.streetNameHeb, deal.houseNum),
    street: deal.streetNameHeb ?? "ללא רחוב",
    neighborhood: deal.neighborhood ?? input.neighborhood,
    rooms: deal.assetRoomNum ?? null,
    sqm: deal.assetArea ?? null,
    floor: deal.floorNo ?? null,
    nonBuiltSqm: null,
    price: deal.dealAmount as number,
    pricePerSqm: deal.assetArea ? Math.round((deal.dealAmount as number) / deal.assetArea) : null,
    matchScore: entry.matchScore,
    matchLevel,
    matchLabel,
    matchReason,
    dealDate: formatComparableDealDate(deal.dealDate as string),
    propertyType: deal.propertyTypeDescription ?? deal.dealNatureDescription ?? "דירה",
    };
  });
}

function buildStreetSuggestions(
  deals: CmaComparableDeal[],
  pageData: NadlanNeighborhoodPage | null,
  input: z.infer<typeof cmaInputSchema>,
  cityName: string,
) {
  const allCandidateStreets = Array.from(
    new Set([
      ...deals.map((deal) => deal.street).filter((street) => street && street !== "ללא רחוב"),
      ...(pageData?.otherNeighborhoodStreets ?? [])
        .map((street) => {
          const title = street.title;
          if (typeof title === "string") return title.trim();
          if (typeof title === "number") return String(title).trim();
          return "";
        })
        .filter(Boolean),
    ]),
  );

  const filteredByStreet = allCandidateStreets
    .filter((street) => {
      const normalizedStreet = normalizeHebrewToken(street);
      const normalizedInputStreet = normalizeHebrewToken(input.street);
      if (!normalizedInputStreet) return true;
      return (
        normalizedStreet === normalizedInputStreet ||
        normalizedStreet.includes(normalizedInputStreet) ||
        normalizedInputStreet.includes(normalizedStreet)
      );
    })
    .slice(0, 8);

  const streets = filteredByStreet.length ? filteredByStreet : allCandidateStreets.slice(0, 8);

  return streets.map((street) => ({
    street,
    searchQuery: `${street}, ${input.neighborhood}, ${cityName}, ${input.rooms} חדרים`,
    searchUrl: buildYad2StreetSearchUrl(street, input.neighborhood, input.rooms, cityName),
  })) satisfies CmaStreetSuggestion[];
}

type AnthropicErrorPayload = {
  error?: {
    type?: string;
    message?: string;
  };
};

type AnthropicModelListPayload = {
  data?: Array<{
    id?: string;
  }>;
};

async function fetchAnthropicModelIds(apiKey: string): Promise<string[]> {
  const response = await fetch("https://api.anthropic.com/v1/models", {
    method: "GET",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
  });

  if (!response.ok) {
    return [];
  }

  const payload = (await response.json()) as AnthropicModelListPayload;
  return (payload.data ?? [])
    .map((model) => model.id ?? "")
    .filter(Boolean);
}

async function requestAnthropicMarketing(prompt: string, apiKey: string) {
  const preferredModels = [
    "claude-sonnet-4-20250514",
    "claude-sonnet-4-6",
    "claude-sonnet-4-5",
    "claude-3-7-sonnet-latest",
    "claude-3-7-sonnet-20250219",
    "claude-3-5-sonnet-latest",
    "claude-3-5-sonnet-20241022",
  ];
  let availableModels: string[] = [];
  try {
    availableModels = await fetchAnthropicModelIds(apiKey);
  } catch {
    availableModels = [];
  }

  const models = availableModels.length
    ? Array.from(
        new Set([
          ...preferredModels.filter((model) => availableModels.includes(model)),
          ...availableModels.filter((model) => model.includes("sonnet")),
          ...availableModels,
        ]),
      )
    : preferredModels;

  let lastErrorMessage = "שגיאה בקריאה ל-Claude API";

  for (let index = 0; index < models.length; index += 1) {
    const model = models[index];
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1500,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (response.ok) {
      const data = (await response.json()) as {
        content?: Array<{ text?: string }>;
      };
      return data.content?.[0]?.text ?? "";
    }

    let payload: AnthropicErrorPayload | null = null;
    try {
      payload = (await response.json()) as AnthropicErrorPayload;
    } catch {
      payload = null;
    }

    const errorType = payload?.error?.type ?? "";
    const errorMessage = payload?.error?.message ?? response.statusText;
    lastErrorMessage = errorMessage || "שגיאה בקריאה ל-Claude API";

    const canTryFallback =
      response.status === 404 ||
      errorType === "not_found_error" ||
      errorType === "invalid_request_error" ||
      response.status === 400 ||
      /model|pattern|not found/i.test(lastErrorMessage);

    if (!canTryFallback || index === models.length - 1) {
      throw new Error(lastErrorMessage);
    }
  }

  throw new Error(lastErrorMessage);
}

function decodeBase64File(dataBase64: string) {
  const normalized = dataBase64.includes(",") ? dataBase64.split(",").pop() ?? "" : dataBase64;
  return Buffer.from(normalized, "base64");
}

function slugifyFilename(value: string) {
  const [baseName, extension = ""] = value.replace(/\s+/g, "-").split(/\.(?=[^.]+$)/);
  const safeBase = baseName.replace(/[^a-zA-Z0-9\-_א-ת]/g, "").slice(0, 80) || `image-${Date.now()}`;
  const safeExtension = extension.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
  return safeExtension ? `${safeBase}.${safeExtension}` : safeBase;
}

async function resolveStoredImage(
  storagePath: string,
  image: z.infer<typeof storedOrUploadedImageSchema>,
  fallbackName: string,
) {
  if (!image) return null;
  if (typeof image === "string") return image;

  const binary = decodeBase64File(image.dataBase64);
  const upload = await storagePut(
    `${storagePath}/${Date.now()}-${slugifyFilename(image.name || fallbackName)}`,
    binary,
    image.mimeType,
  );

  return upload.url;
}

async function resolveStoredMedia(
  storagePath: string,
  media: z.infer<typeof storedOrUploadedMediaSchema>,
  fallbackName: string,
) {
  if (!media) return null;
  if (typeof media === "string") return media;

  const binary = decodeBase64File(media.dataBase64);
  const upload = await storagePut(
    `${storagePath}/${Date.now()}-${slugifyFilename(media.name || fallbackName)}`,
    binary,
    media.mimeType,
  );

  return upload.url;
}

async function uploadImagesForProperty(ownerId: number, images: Array<z.infer<typeof imageInputSchema>>) {
  return Promise.all(
    images.map(async (image, index) => {
      const binary = decodeBase64File(image.dataBase64);
      const upload = await storagePut(
        `team-shay/properties/${ownerId}/${Date.now()}-${index}-${image.name}`,
        binary,
        image.mimeType,
      );

      return {
        imageUrl: upload.url,
        imageKey: upload.key,
        sortOrder: index,
        altText: image.name,
      };
    }),
  );
}

function resolveFeaturedUploadUrl(
  uploadedImages: Awaited<ReturnType<typeof uploadImagesForProperty>>,
  featuredImageIndex?: number | null,
) {
  if (featuredImageIndex == null) {
    return uploadedImages[0]?.imageUrl ?? null;
  }

  return uploadedImages[featuredImageIndex]?.imageUrl ?? uploadedImages[0]?.imageUrl ?? null;
}

function applyTemplatePlaceholders(
  template: string,
  values: Record<string, string | number | null | undefined>,
) {
  let message = template;
  for (const [key, value] of Object.entries(values)) {
    message = message.replace(new RegExp(`\\{${key}\\}`, "g"), value == null ? "" : String(value));
  }
  return message;
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),
  publicSite: router({
    home: publicProcedure.query(async () => {
      await ensureCmsSeedData();
      return getHomepagePayload();
    }),
    properties: publicProcedure
      .input(
        z
          .object({
            area: z.string().trim().optional(),
            minPrice: z.number().int().positive().optional(),
            maxPrice: z.number().int().positive().optional(),
            status: z.enum(["חדש", "בלעדי", "למכירה", "להשכרה", "נמכר", "הושכר"]).optional(),
          })
          .optional(),
      )
      .query(async ({ input }) => listPublishedProperties(input)),
    projects: publicProcedure.query(async () => listPublishedProjects()),
    propertyById: publicProcedure
      .input(z.object({ propertyId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const property = await getPropertyById(input.propertyId);
        if (!property?.isPublished) {
          return null;
        }

        return property;
      }),
    submitLead: publicProcedure.input(leadInputSchema).mutation(async ({ input }) => {
      let leadId = 0;
      let leadSaved = false;

      try {
        leadId = await createLeadSubmission({
          fullName: input.fullName,
          phone: input.phone,
          neighborhood: input.neighborhood,
          rooms: input.rooms,
          sqm: input.sqm,
          notes: input.notes ?? null,
          source: input.source ?? null,
          leadType: input.leadType ?? null,
          marketingConsent: input.marketingConsent,
        });
        leadSaved = true;
      } catch (error) {
        console.warn("[LeadSubmission] Lead was not saved, continuing with email notification:", error);
        leadId = Date.now();
      }

      const emailSent = await sendLeadNotificationEmail({
        leadId,
        fullName: input.fullName,
        phone: input.phone,
        neighborhood: input.neighborhood,
        rooms: input.rooms,
        sqm: input.sqm,
        notes: input.notes ?? null,
        source: input.source ?? null,
        leadType: input.leadType ?? null,
        marketingConsent: input.marketingConsent,
      });

      return {
        success: true,
        leadSaved,
        leadId,
        emailSent,
      } as const;
    }),
  }),
  agent: router({
    me: publicProcedure.query(async ({ ctx }) => {
      await ensureDefaultAgentAccounts();
      return ctx.agentSession;
    }),
    propertyById: agentProcedure
      .input(z.object({ propertyId: z.number().int().positive() }))
      .query(async ({ input }) => {
        return getPropertyById(input.propertyId);
      }),
    login: publicProcedure
      .input(
        z.object({
          email: z.string().email(),
          password: z.string().min(1),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const agent = await authenticateAgent(input.email, input.password);
        if (!agent) {
          throw new Error("פרטי ההתחברות אינם תקינים");
        }

        const cookieOptions = getSessionCookieOptions(ctx.req);
        const sessionToken = await createAgentSessionToken(agent.id);

        ctx.res.cookie("team_shay_agent_session", String(agent.id), {
          ...cookieOptions,
          maxAge: 1000 * 60 * 60 * 24 * 14,
        });

        return {
          success: true,
          sessionToken,
          agent: {
            id: agent.id,
            name: agent.name,
            email: agent.email,
            phone: agent.phone,
            accountRole: agent.accountRole,
            roleTitle: agent.roleTitle,
            photoUrl: agent.photoUrl,
          },
        };
      }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie("team_shay_agent_session", { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
    listProperties: agentProcedure.query(async () => {
      return listAllProperties();
    }),
    createProperty: agentProcedure
      .input(propertyInputSchema)
      .mutation(async ({ ctx, input }) => {
        const uploadedImages = await uploadImagesForProperty(ctx.agentSession.id, input.images);
        const featuredImageUrl = resolveFeaturedUploadUrl(uploadedImages, input.featuredImageIndex);

        const propertyId = await createAgentProperty(
          {
            agentId: ctx.agentSession.id,
            title: input.title,
            address: input.address,
            street: input.street ?? null,
            neighborhood: input.neighborhood,
            city: input.city,
            price: input.price,
            rooms: input.rooms,
            sqm: input.sqm,
            builtSqm: input.builtSqm ?? null,
            outdoorSpace: input.outdoorSpace ?? null,
            floor: input.floor ?? null,
            status: input.status,
            description: input.description,
            descriptionHtml: input.descriptionHtml ?? null,
            featuredImageUrl,
            isPublished: input.isPublished,
          },
          uploadedImages,
        );

        return {
          success: true,
          propertyId,
        };
      }),
    updateProperty: agentProcedure
      .input(z.object({ propertyId: z.number().int().positive(), data: propertyInputSchema }))
      .mutation(async ({ ctx, input }) => {
        const uploadedImages = await uploadImagesForProperty(ctx.agentSession.id, input.data.images);
        const existingProperty = await getPropertyById(input.propertyId);
        if (!existingProperty) {
          throw new Error("הנכס המבוקש לא נמצא.");
        }
        const featuredImageUrl = uploadedImages.length
          ? resolveFeaturedUploadUrl(uploadedImages, input.data.featuredImageIndex)
          : input.data.featuredImageUrl ?? existingProperty.featuredImageUrl;

        await updatePropertyById(
          input.propertyId,
          {
            title: input.data.title,
            address: input.data.address,
            street: input.data.street ?? null,
            neighborhood: input.data.neighborhood,
            city: input.data.city,
            price: input.data.price,
            rooms: input.data.rooms,
            sqm: input.data.sqm,
            builtSqm: input.data.builtSqm ?? null,
            outdoorSpace: input.data.outdoorSpace ?? null,
            floor: input.data.floor ?? null,
            status: input.data.status,
            description: input.data.description,
            descriptionHtml: input.data.descriptionHtml ?? null,
            featuredImageUrl,
            isPublished: input.data.isPublished,
          },
          uploadedImages,
        );

        return { success: true } as const;
      }),
    deleteProperty: agentProcedure
      .input(z.object({ propertyId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        await deletePropertyById(input.propertyId);
        return { success: true } as const;
      }),
    generateMarketing: agentProcedure
      .input(marketingInputSchema)
      .mutation(async ({ ctx, input }) => {
        if (!input.neighborhood && !input.street) {
          throw new Error("יש למלא לפחות שכונה או רחוב");
        }

        const fallbackOutput = buildFallbackMarketingOutput(input, ctx.agentSession.phone);
        const apiKey = process.env.VITE_ANTHROPIC_KEY;
        if (!apiKey) {
          return {
            ...fallbackOutput,
            yad2: sanitizeYad2Copy(fallbackOutput.yad2),
          };
        }

        try {
          const raw = await requestAnthropicMarketing(buildMarketingPrompt(input, ctx.agentSession.phone), apiKey);
          const output = {
            yad2: extractMarketingSection(raw, /─── יד2 ───\n([\s\S]*?)(?=─── פייסבוק ───|$)/),
            facebook: extractMarketingSection(raw, /─── פייסבוק ───\n([\s\S]*?)(?=─── וואטסאפ ───|$)/),
            whatsapp: extractMarketingSection(raw, /─── וואטסאפ ───\n([\s\S]*?)(?=─── אינסטגרם ───|$)/),
            instagram: extractMarketingSection(raw, /─── אינסטגרם ───\n([\s\S]*?)$/),
          };

          return {
            yad2: sanitizeYad2Copy(output.yad2 || fallbackOutput.yad2),
            facebook: output.facebook || fallbackOutput.facebook,
            whatsapp: output.whatsapp || fallbackOutput.whatsapp,
            instagram: output.instagram || fallbackOutput.instagram,
          };
        } catch {
          return {
            ...fallbackOutput,
            yad2: sanitizeYad2Copy(fallbackOutput.yad2),
          };
        }
      }),
    generateCma: agentProcedure
      .input(cmaInputSchema)
      .mutation(async ({ input }) => {
        try {
          let neighborhoodRef: Awaited<ReturnType<typeof fetchNeighborhoodReference>> | null = null;
          try {
            neighborhoodRef = await fetchNeighborhoodReference(
              input.neighborhood.trim(),
              input.city.trim(),
              input.street.trim(),
              input.houseNumber.trim(),
            );
            console.info("[CMA] reference resolved", {
              city: input.city.trim(),
              neighborhood: input.neighborhood.trim(),
              street: input.street.trim(),
              houseNumber: input.houseNumber.trim(),
              label: neighborhoodRef.label,
            });
          } catch (error) {
            console.warn("[CMA] GovMap address reference unavailable; continuing with public address data", error instanceof Error ? error.message : error);
          }

          let nearbyStreetNames = new Set<string>();
          let rawDeals: NonNullable<GovmapNeighborhoodDealsPayload["data"]> = [];
          if (input.recaptchaToken && neighborhoodRef) {
            try {
              const officialBase = neighborhoodRef.addressId ?? null;
              if (officialBase != null) {
                rawDeals = await fetchNadlanDealData("addr_id", officialBase, input.recaptchaToken, input);
              }

              if (!rawDeals.length && typeof neighborhoodRef.govmapNeighborhoodId === "number" && Number.isFinite(neighborhoodRef.govmapNeighborhoodId)) {
                const legacyNeighborhoodId = await getLegacyNeighborhoodId(neighborhoodRef.govmapNeighborhoodId);
                rawDeals = await fetchNadlanDealData("neighborhoodId", legacyNeighborhoodId, input.recaptchaToken, input);
              }
              console.info("[CMA] official Nadlan deal-data loaded", { count: rawDeals.length });
            } catch (error) {
              console.warn("[CMA] official Nadlan deal-data unavailable; continuing with existing sources", error instanceof Error ? error.message : error);
            }
          }

          if (input.street.trim() && input.houseNumber.trim()) {
            try {
              if (!rawDeals.length) rawDeals = await fetchOverAddressDeals(input);
              console.info("[CMA] exact address deals loaded", { count: rawDeals.length });
            } catch (error) {
              console.warn("[CMA] exact address lookup unavailable", error instanceof Error ? error.message : error);
            }
          }

          if (!rawDeals.length && input.recaptchaToken && neighborhoodRef) {
            try {
              const govmapResult = await fetchNeighborhoodDealsPolygonId(neighborhoodRef.point, input.recaptchaToken);
              nearbyStreetNames = govmapResult.nearbyStreetNames;
              rawDeals = await fetchGovmapNeighborhoodDeals(govmapResult.polygonId, input.recaptchaToken, 100);
            } catch (error) {
              console.warn("[CMA] Govmap deals unavailable, using public address data", error instanceof Error ? error.message : error);
            }
          }

          let pageData: NadlanNeighborhoodPage | null = null;
          if (neighborhoodRef && typeof neighborhoodRef.govmapNeighborhoodId === "number" && Number.isFinite(neighborhoodRef.govmapNeighborhoodId)) {
            try {
              const legacyNeighborhoodId = await getLegacyNeighborhoodId(neighborhoodRef.govmapNeighborhoodId);
              pageData = await fetchNadlanNeighborhoodPage(legacyNeighborhoodId);
              nearbyStreetNames = new Set(
                pageData.otherNeighborhoodStreets
                  ?.map((street) => normalizeHebrewToken(street.title == null ? "" : String(street.title)))
                  .filter(Boolean) ?? [],
              );
            } catch {
              pageData = null;
            }
          }

          // The new site returns the exact building first. If that building
          // has fewer than three usable matches, widen to the same official
          // neighborhood dataset before falling back to the older sources.
          if (input.recaptchaToken && pageData?.neighborhoodId != null) {
            const currentComparableDeals = selectComparableDeals(rawDeals, input, nearbyStreetNames);
            if (currentComparableDeals.length < 3) {
              try {
                const neighborhoodDeals = await fetchNadlanDealData(
                  "neighborhoodId",
                  pageData.neighborhoodId,
                  input.recaptchaToken,
                  input,
                );
                const existingDealKeys = new Set(
                  rawDeals.map((deal) => `${deal.dealDate}|${deal.dealAmount}|${deal.streetNameHeb}|${deal.houseNum}`),
                );
                rawDeals = [
                  ...rawDeals,
                  ...neighborhoodDeals.filter(
                    (deal) => !existingDealKeys.has(`${deal.dealDate}|${deal.dealAmount}|${deal.streetNameHeb}|${deal.houseNum}`),
                  ),
                ];
                console.info("[CMA] widened to official neighborhood deal-data", { count: neighborhoodDeals.length });
              } catch (error) {
                console.warn("[CMA] official neighborhood widening unavailable", error instanceof Error ? error.message : error);
              }
            }
          }

          if (!rawDeals.length) {
            rawDeals = await fetchOverDeals(input);
          }

          // An exact parcel can contain transactions that do not match the
          // requested rooms/area. Widen based on comparable results, not raw
          // row count, so sparse buildings can still use the same street.
          let deals = selectComparableDeals(rawDeals, input, nearbyStreetNames);

          if (deals.length < 3 && input.street.trim()) {
            const sameStreetDeals = await fetchOverDeals(input, "", input.street.trim());
            const existingDealKeys = new Set(rawDeals.map((deal) => `${deal.dealDate}|${deal.dealAmount}|${deal.streetNameHeb}|${deal.houseNum}`));
            rawDeals = [
              ...rawDeals,
              ...sameStreetDeals.filter(
                (deal) => !existingDealKeys.has(`${deal.dealDate}|${deal.dealAmount}|${deal.streetNameHeb}|${deal.houseNum}`),
              ),
            ];
            deals = selectComparableDeals(rawDeals, input, nearbyStreetNames);
          }

          if (deals.length < 3 && nearbyStreetNames.size) {
            const existingDealKeys = new Set(rawDeals.map((deal) => `${deal.dealDate}|${deal.dealAmount}|${deal.streetNameHeb}|${deal.houseNum}`));
            for (const nearbyStreet of Array.from(nearbyStreetNames).slice(0, 8)) {
              const nearbyDeals = await fetchOverDeals(input, "", nearbyStreet);
              rawDeals = [
                ...rawDeals,
                ...nearbyDeals.filter(
                  (deal) => !existingDealKeys.has(`${deal.dealDate}|${deal.dealAmount}|${deal.streetNameHeb}|${deal.houseNum}`),
                ),
              ];
              deals = selectComparableDeals(rawDeals, input, nearbyStreetNames);
              if (deals.length >= 3) break;
            }
          }
          console.info("[CMA] deals loaded", {
            rawDeals: rawDeals.length,
            selectedDeals: deals.length,
            nearbyStreets: nearbyStreetNames.size,
          });
          if (deals.length === 0) {
            throw new Error("לא נמצאו עסקאות השוואה מתאימות עבור השכונה והחדרים שבחרת.");
          }

          const cityName = (pageData?.settlementName ?? input.city.trim() ?? "").trim() || CMA_DEFAULT_CITY_NAME;
          const streetSuggestions = buildStreetSuggestions(deals, pageData, input, cityName);
          const fallbackSummary = buildFallbackCmaSummary(input, deals, pageData);
          const apiKey = process.env.VITE_ANTHROPIC_KEY;

          let aiSummary = fallbackSummary;
          if (apiKey) {
            try {
              const rawSummary = await requestAnthropicMarketing(buildCmaPrompt(input, deals, pageData, cityName, fallbackSummary), apiKey);
              aiSummary = parseCmaAiResponse(rawSummary, fallbackSummary);
            } catch {
              aiSummary = fallbackSummary;
            }
          }

          const broadSearchQuery = `site:yad2.co.il/realestate/forsale ${input.street || ""} ${input.houseNumber || ""} ${input.neighborhood} ${cityName} ${input.rooms} חדרים`;

          return {
            neighborhoodLabel: pageData?.neighborhoodName ?? neighborhoodRef?.label ?? input.neighborhood.trim(),
            settlementName: cityName,
            deals,
            streetSuggestions,
            broadSearchUrl: `https://www.google.com/search?q=${encodeURIComponent(broadSearchQuery)}`,
            aiSummary,
            stats: {
              averagePricePerSqm: aiSummary.averagePricePerSqm,
              averageDealPrice: Math.round(deals.reduce((sum, deal) => sum + deal.price, 0) / deals.length),
              matchingDealsCount: deals.length,
            },
          };
        } catch (error) {
          console.error("[CMA] generation failed", error instanceof Error ? error.message : error);
          return buildManualCmaFallback(input, error);
        }
      }),
  }),
  admin: router({
    me: publicProcedure.query(({ ctx }) => {
      return ctx.agentSession ?? null;
    }),
    login: publicProcedure
      .input(
        z.object({
          email: z.string().email(),
          password: z.string().min(1),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const account = await authenticateAgent(input.email, input.password);
        if (!account) {
          throw new Error("פרטי ההתחברות אינם תקינים");
        }

        const cookieOptions = getSessionCookieOptions(ctx.req);
        const sessionToken = await createAgentSessionToken(account.id);

        ctx.res.cookie("team_shay_agent_session", String(account.id), {
          ...cookieOptions,
          maxAge: 1000 * 60 * 60 * 24 * 14,
        });

        return {
          success: true,
          sessionToken,
          admin: {
            id: account.id,
            name: account.name,
            email: account.email,
            phone: account.phone,
            accountRole: account.accountRole,
            roleTitle: account.roleTitle,
          },
        } as const;
      }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie("team_shay_agent_session", { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
    dashboard: agentProcedure.query(async () => {
      await ensureCmsSeedData();
      const [settings, testimonialsRows, staff, propertiesRows, leads, marketingSection, projects] = await Promise.all([
        getSiteSettings(),
        listAllTestimonials(),
        listStaffAccounts(),
        listAllProperties(),
        listLeadSubmissions(),
        getMarketingSection(),
        getProjects(),
      ]);

      return {
        settings,
        marketingSection,
        testimonials: testimonialsRows,
        staff,
        properties: propertiesRows,
        leads,
        projects,
      };
    }),
    updateSiteSettings: agentProcedure.input(siteSettingsInputSchema).mutation(async ({ input }) => {
      const resolvedInput = {
        ...input,
        headerLogoUrl: await resolveStoredImage("team-shay/site-settings/header-logo", input.headerLogoUrl, "header-logo"),
        footerLogoUrl: await resolveStoredImage("team-shay/site-settings/footer-logo", input.footerLogoUrl, "footer-logo"),
        heroBackgroundUrl: await resolveStoredImage("team-shay/site-settings/hero-background", input.heroBackgroundUrl, "hero-background"),
        shayAboutImageUrl: await resolveStoredImage("team-shay/site-settings/shay-about", input.shayAboutImageUrl, "shay-about"),
      };
      await updateSiteSettings(resolvedInput);
      return { success: true } as const;
    }),
    updateMarketingSection: agentProcedure.input(marketingSectionInputSchema).mutation(async ({ input }) => {
      const existingSection = await getMarketingSection();
      const existingItems = new Map(existingSection.items.map((item) => [item.id, item]));
      const resolvedItems = await Promise.all(
        input.items.map(async (item, index) => ({
          ...item,
          mediaUrl:
            (await resolveStoredMedia(
              `team-shay/marketing-section/${item.id}`,
              item.mediaUrl ?? existingItems.get(item.id)?.mediaUrl ?? null,
              `marketing-${index + 1}`,
            )) || "",
          posterUrl: await resolveStoredMedia(
            `team-shay/marketing-section/${item.id}/poster`,
            item.posterUrl ?? existingItems.get(item.id)?.posterUrl ?? null,
            `marketing-poster-${index + 1}`,
          ),
        })),
      );
      const marketingSection = await saveMarketingSection({ ...input, items: resolvedItems });
      return { success: true, marketingSection } as const;
    }),
    uploadMarketingMedia: agentProcedure
      .input(z.object({
        itemId: z.string().min(1),
        kind: z.enum(["media", "poster"]),
        media: imageInputSchema,
      }))
      .mutation(async ({ input }) => {
        const storagePath = input.kind === "poster"
          ? `team-shay/marketing-section/${input.itemId}/poster`
          : `team-shay/marketing-section/${input.itemId}`;
        const url = await resolveStoredMedia(storagePath, input.media, `marketing-${input.kind}`);
        if (!url) throw new Error("העלאת המדיה נכשלה.");
        return { url } as const;
      }),
    updateProjects: adminProcedure
      .input(z.object({ projects: z.array(projectInputSchema).max(30) }))
      .mutation(async ({ input }) => {
        const projects = await Promise.all(
          input.projects.map(async (project, index) => ({
            ...project,
            id: project.id || crypto.randomUUID(),
            coverImageUrl: await resolveStoredImage(
              `team-shay/projects/${project.id || index + 1}`,
              project.coverImageUrl,
              `project-${index + 1}`,
            ),
          })),
        );
        return { success: true, projects: await updateProjects(projects) } as const;
      }),
    listStaff: agentProcedure.query(async () => listStaffAccounts()),
    createStaff: agentProcedure.input(staffInputSchema).mutation(async ({ input }) => {
      const normalizedEmail = input.email.toLowerCase();
      const photoUrl = await resolveStoredImage(
        `team-shay/staff/${normalizedEmail}`,
        input.photoUrl,
        `${input.name}-profile`,
      );

      const accountId = await createStaffAccount({
        accountRole: input.accountRole,
        name: input.name,
        email: normalizedEmail,
        phone: input.phone,
        passwordHash: hashAgentPassword(input.password ?? passwordFromAgentEmail(normalizedEmail)),
        roleTitle: input.roleTitle,
        bio: input.bio ?? null,
        photoUrl,
        sortOrder: input.sortOrder,
        isFeaturedOnHomepage: input.isFeaturedOnHomepage,
        isActive: input.isActive,
        managedByAdmin: true,
      });

      return { success: true, accountId } as const;
    }),
    updateStaff: agentProcedure
      .input(z.object({ accountId: z.number().int().positive(), data: staffInputSchema.partial() }))
      .mutation(async ({ input }) => {
        const normalizedEmail = input.data.email?.toLowerCase();
        const { photoUrl, password, ...staffData } = input.data;
        const resolvedPhotoUrl = input.data.photoUrl === undefined
          ? undefined
          : await resolveStoredImage(
              `team-shay/staff/${normalizedEmail ?? input.accountId}`,
              photoUrl,
              `staff-${input.accountId}`,
            );
        const nextData = {
          ...staffData,
          ...(normalizedEmail ? { email: normalizedEmail } : {}),
          ...(password ? { passwordHash: hashAgentPassword(password) } : {}),
          ...(resolvedPhotoUrl !== undefined ? { photoUrl: resolvedPhotoUrl } : {}),
        };

        await updateStaffAccount(input.accountId, nextData);
        return { success: true } as const;
      }),
    deleteStaff: agentProcedure
      .input(z.object({ accountId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        await deleteStaffAccount(input.accountId);
        return { success: true } as const;
      }),
    listTestimonials: agentProcedure.query(async () => listAllTestimonials()),
    createTestimonial: agentProcedure.input(testimonialInputSchema).mutation(async ({ input }) => {
      const testimonialId = await createTestimonial({
        ...input,
        whatsappImageUrl: await resolveStoredMedia(
          `team-shay/testimonials/${input.sourceName}`,
          input.whatsappImageUrl,
          `${input.sourceName}-testimonial`,
        ),
        posterUrl: await resolveStoredImage(
          `team-shay/testimonials/${input.sourceName}`,
          input.posterUrl,
          `${input.sourceName}-testimonial-poster`,
        ),
      });
      return { success: true, testimonialId } as const;
    }),
    updateTestimonial: agentProcedure
      .input(z.object({ testimonialId: z.number().int().positive(), data: testimonialInputSchema.partial() }))
      .mutation(async ({ input }) => {
        await updateTestimonial(input.testimonialId, {
          ...input.data,
          whatsappImageUrl: await resolveStoredMedia(
            `team-shay/testimonials/${input.data.sourceName ?? input.testimonialId}`,
            input.data.whatsappImageUrl,
            `testimonial-${input.testimonialId}`,
          ),
          posterUrl: await resolveStoredImage(
            `team-shay/testimonials/${input.data.sourceName ?? input.testimonialId}`,
            input.data.posterUrl,
            `testimonial-${input.testimonialId}-poster`,
          ),
        });
        return { success: true } as const;
      }),
    deleteTestimonial: agentProcedure
      .input(z.object({ testimonialId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        await deleteTestimonial(input.testimonialId);
        return { success: true } as const;
      }),
    listLeads: agentProcedure.query(async () => listLeadSubmissions()),
    listProperties: agentProcedure.query(async () => listAllProperties()),
    propertyById: agentProcedure
      .input(z.object({ propertyId: z.number().int().positive() }))
      .query(async ({ input }) => getPropertyById(input.propertyId)),
    createProperty: agentProcedure
      .input(propertyInputSchema.extend({ agentId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const uploadedImages = await uploadImagesForProperty(ctx.agentSession?.id ?? input.agentId, input.images);
        const featuredImageUrl = resolveFeaturedUploadUrl(uploadedImages, input.featuredImageIndex);
        const propertyId = await createAgentProperty(
          {
            agentId: input.agentId,
            title: input.title,
            address: input.address,
            street: input.street ?? null,
            neighborhood: input.neighborhood,
            city: input.city,
            price: input.price,
            rooms: input.rooms,
            sqm: input.sqm,
            builtSqm: input.builtSqm ?? null,
            outdoorSpace: input.outdoorSpace ?? null,
            floor: input.floor ?? null,
            status: input.status,
            description: input.description,
            descriptionHtml: input.descriptionHtml ?? null,
            featuredImageUrl,
            isPublished: input.isPublished,
          },
          uploadedImages,
        );

        return { success: true, propertyId } as const;
      }),
    updateProperty: agentProcedure
      .input(z.object({ propertyId: z.number().int().positive(), data: propertyInputSchema }))
      .mutation(async ({ ctx, input }) => {
        const existing = await getPropertyById(input.propertyId);
        if (!existing) {
          throw new Error("הנכס המבוקש לא נמצא.");
        }

        const uploadedImages = await uploadImagesForProperty(
          ctx.agentSession?.id ?? existing.agentId,
          input.data.images,
        );
        const featuredImageUrl = uploadedImages.length
          ? resolveFeaturedUploadUrl(uploadedImages, input.data.featuredImageIndex)
          : input.data.featuredImageUrl ?? existing.featuredImageUrl;

        await updatePropertyById(
          input.propertyId,
          {
            agentId: input.data.agentId ?? existing.agentId,
            title: input.data.title,
            address: input.data.address,
            street: input.data.street ?? null,
            neighborhood: input.data.neighborhood,
            city: input.data.city,
            price: input.data.price,
            rooms: input.data.rooms,
            sqm: input.data.sqm,
            builtSqm: input.data.builtSqm ?? null,
            outdoorSpace: input.data.outdoorSpace ?? null,
            floor: input.data.floor ?? null,
            status: input.data.status,
            description: input.data.description,
            descriptionHtml: input.data.descriptionHtml ?? null,
            featuredImageUrl,
            isPublished: input.data.isPublished,
          },
          uploadedImages,
        );

        return { success: true } as const;
      }),
    deleteProperty: agentProcedure
      .input(z.object({ propertyId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        await deletePropertyById(input.propertyId);
        return { success: true } as const;
      }),
  }),

  crm: router({
    list: agentProcedure
      .input(
        z.object({
          search: z.string().optional(),
          agentId: z.number().int().positive().optional(),
        })
      )
      .query(async ({ input }) => {
        return listCrmLeads({ agentId: input.agentId ?? null, search: input.search });
      }),

    getById: agentProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ input }) => {
        return getCrmLeadById(input.id);
      }),

    create: agentProcedure
      .input(
        z.object({
          name: z.string().min(1),
          phone: z.string().min(1),
          secondaryPhone: z.string().optional().nullable(),
          email: z.string().email().optional().nullable(),
          neighborhood: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
          tags: z.string().optional().default(""),
          leadStatus: z.enum(["חדש", "פעיל", "ממתין", "סגור", "לא רלוונטי"]).optional().default("חדש"),
          source: z.string().optional().nullable(),
          agentId: z.number().int().positive().optional().nullable(),
          leadType: z.string().optional().nullable(),
          budgetMin: z.number().optional().nullable(),
          budgetMax: z.number().optional().nullable(),
          desiredBudget: z.string().optional().nullable(),
          processStage: z.string().optional().nullable(),
          lastContact: z.string().optional().nullable(),
          meetingDate: z.string().optional().nullable(),
          meetingTime: z.string().optional().nullable(),
          meetingNotes: z.string().optional().nullable(),
          meetingLocation: z.string().optional().nullable(),
          propertyNeighborhood: z.string().optional().nullable(),
          propertyStreet: z.string().optional().nullable(),
          propertyCity: z.string().optional().nullable(),
          propertyRooms: z.string().optional().nullable(),
          propertyType: z.string().optional().nullable(),
          currentPropertyPrice: z.number().optional().nullable(),
          exclusivityStartDate: z.string().optional().nullable(),
          exclusivityEndDate: z.string().optional().nullable(),
          marketingPrice: z.number().optional().nullable(),
          ownerName: z.string().optional().nullable(),
          desiredNeighborhoods: z.array(z.string()).optional(),
          desiredRooms: z.string().optional().nullable(),
          desiredPropertyType: z.string().optional().nullable(),
          askingPrice: z.number().optional().nullable(),
          rentalPrice: z.number().optional().nullable(),
          dealDate: z.string().optional().nullable(),
          finalPrice: z.number().optional().nullable(),
          lastTransactionDate: z.string().optional().nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const isAdmin = ctx.agentSession.accountRole === "admin";
        const agentId = isAdmin ? (input.agentId ?? ctx.agentSession.id) : ctx.agentSession.id;
        const id = await createCrmLead({
          agentId,
          name: input.name,
          phone: input.phone,
          secondaryPhone: input.secondaryPhone ?? null,
          email: input.email ?? null,
          neighborhood: input.neighborhood ?? null,
          notes: input.notes ?? null,
          tags: input.tags,
          leadStatus: input.leadStatus,
          source: input.source ?? null,
          leadType: input.leadType ?? null,
          budgetMin: input.budgetMin ?? null,
          budgetMax: input.budgetMax ?? null,
          desiredBudget: input.desiredBudget ?? null,
          processStage: input.processStage ?? null,
          lastContact: input.lastContact ?? null,
          meetingDate: input.meetingDate ?? null,
          meetingTime: input.meetingTime ?? null,
          meetingNotes: input.meetingNotes ?? null,
          meetingLocation: input.meetingLocation ?? null,
          propertyNeighborhood: input.propertyNeighborhood ?? null,
          propertyStreet: input.propertyStreet ?? null,
          propertyCity: input.propertyCity ?? null,
          propertyRooms: input.propertyRooms ?? null,
          propertyType: input.propertyType ?? null,
          currentPropertyPrice: input.currentPropertyPrice ?? null,
          exclusivityStartDate: input.exclusivityStartDate ?? null,
          exclusivityEndDate: input.exclusivityEndDate ?? null,
          marketingPrice: input.marketingPrice ?? null,
          ownerName: input.ownerName ?? null,
          desiredNeighborhoods: input.desiredNeighborhoods ?? [],
          desiredRooms: input.desiredRooms ?? null,
          desiredPropertyType: input.desiredPropertyType ?? null,
          askingPrice: input.askingPrice ?? null,
          rentalPrice: input.rentalPrice ?? null,
          dealDate: input.dealDate ?? null,
          finalPrice: input.finalPrice ?? null,
          lastTransactionDate: input.lastTransactionDate ?? null,
        });
        return { id };
      }),

    update: agentProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          name: z.string().min(1).optional(),
          phone: z.string().min(1).optional(),
          secondaryPhone: z.string().optional().nullable(),
          email: z.string().email().optional().nullable(),
          neighborhood: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
          tags: z.string().optional(),
          leadStatus: z.enum(["חדש", "פעיל", "ממתין", "סגור", "לא רלוונטי"]).optional(),
          source: z.string().optional().nullable(),
          agentId: z.number().int().positive().optional().nullable(),
          leadType: z.string().optional().nullable(),
          budgetMin: z.number().optional().nullable(),
          budgetMax: z.number().optional().nullable(),
          desiredBudget: z.string().optional().nullable(),
          processStage: z.string().optional().nullable(),
          lastContact: z.string().optional().nullable(),
          meetingDate: z.string().optional().nullable(),
          meetingTime: z.string().optional().nullable(),
          meetingNotes: z.string().optional().nullable(),
          meetingLocation: z.string().optional().nullable(),
          propertyNeighborhood: z.string().optional().nullable(),
          propertyStreet: z.string().optional().nullable(),
          propertyCity: z.string().optional().nullable(),
          propertyRooms: z.string().optional().nullable(),
          propertyType: z.string().optional().nullable(),
          currentPropertyPrice: z.number().optional().nullable(),
          exclusivityStartDate: z.string().optional().nullable(),
          exclusivityEndDate: z.string().optional().nullable(),
          marketingPrice: z.number().optional().nullable(),
          ownerName: z.string().optional().nullable(),
          desiredNeighborhoods: z.array(z.string()).optional(),
          desiredRooms: z.string().optional().nullable(),
          desiredPropertyType: z.string().optional().nullable(),
          askingPrice: z.number().optional().nullable(),
          rentalPrice: z.number().optional().nullable(),
          dealDate: z.string().optional().nullable(),
          finalPrice: z.number().optional().nullable(),
          lastTransactionDate: z.string().optional().nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const isAdmin = ctx.agentSession.accountRole === "admin";
        const { id, ...data } = input;
        if (!isAdmin) {
          const lead = await getCrmLeadById(id);
          if (!lead || lead.agentId !== ctx.agentSession.id) {
            throw new Error("אין הרשאה לעדכן ליד זה");
          }
        }
        if (!isAdmin) {
          delete (data as { agentId?: unknown }).agentId;
        }
        await updateCrmLead(id, data);
        return { success: true } as const;
      }),

    delete: agentProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const isAdmin = ctx.agentSession.accountRole === "admin";
        if (!isAdmin) {
          const lead = await getCrmLeadById(input.id);
          if (!lead || lead.agentId !== ctx.agentSession.id) {
            throw new Error("אין הרשאה למחוק ליד זה");
          }
        }
        await deleteCrmLead(input.id);
        return { success: true } as const;
      }),

    bulkImport: agentProcedure
      .input(
        z.array(
          z.object({
            name: z.string().min(1),
            phone: z.string().min(1),
            email: z.string().email().optional().nullable(),
            neighborhood: z.string().optional().nullable(),
            notes: z.string().optional().nullable(),
            tags: z.string().optional().default(""),
            leadStatus: z.enum(["חדש", "פעיל", "ממתין", "סגור", "לא רלוונטי"]).optional().default("חדש"),
            source: z.string().optional().nullable(),
            agentId: z.number().int().positive().optional().nullable(),
          })
        )
      )
      .mutation(async ({ ctx, input }) => {
        const isAdmin = ctx.agentSession.accountRole === "admin";
        const leads = input.map((item) => ({
          name: item.name,
          phone: item.phone,
          email: item.email ?? null,
          neighborhood: item.neighborhood ?? null,
          notes: item.notes ?? null,
          tags: item.tags,
          leadStatus: item.leadStatus,
          source: item.source ?? null,
          agentId: isAdmin ? (item.agentId ?? ctx.agentSession.id) : ctx.agentSession.id,
        }));
        const count = await bulkImportCrmLeads(leads);
        return { count };
      }),

    deduplicate: adminProcedure.mutation(async () => {
      return await deduplicateCrmLeads();
    }),
  }),

  crm2: router({
    followups: router({
      list: agentProcedure.query(async ({ ctx }) => {
        return listFollowUps(ctx.agentSession.accountRole === "admin" ? null : ctx.agentSession.id);
      }),
      create: agentProcedure
        .input(followupSchema)
        .mutation(async ({ ctx, input }) => {
          return createFollowUp({
            agentId: ctx.agentSession.id,
            leadId: input.leadId,
            scheduledDate: input.scheduledDate,
            type: input.type,
            note: input.note ?? null,
            status: input.status,
          });
        }),
      update: agentProcedure
        .input(z.object({ id: z.number().int().positive(), data: followupSchema.partial() }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getFollowUpById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Follow-up not found");
          }
          return updateFollowUp(input.id, input.data);
        }),
      delete: agentProcedure
        .input(z.object({ id: z.number().int().positive() }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getFollowUpById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Follow-up not found");
          }
          await deleteFollowUp(input.id);
          return { success: true } as const;
        }),
    }),

    tasks: router({
      list: agentProcedure.query(async ({ ctx }) => {
        return listTasks(ctx.agentSession.accountRole === "admin" ? null : ctx.agentSession.id);
      }),
      create: agentProcedure
        .input(taskSchema)
        .mutation(async ({ ctx, input }) => {
          return createTask({
            agentId: ctx.agentSession.id,
            title: input.title,
            description: input.description ?? null,
            dueDate: input.dueDate ?? null,
            priority: input.priority,
            status: input.status,
            leadId: input.leadId ?? null,
            propertyId: input.propertyId ?? null,
          });
        }),
      update: agentProcedure
        .input(z.object({ id: z.number().int().positive(), data: taskSchema.partial() }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getTaskById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Task not found");
          }
          return updateTask(input.id, input.data);
        }),
      delete: agentProcedure
        .input(z.object({ id: z.number().int().positive() }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getTaskById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Task not found");
          }
          await deleteTask(input.id);
          return { success: true } as const;
        }),
    }),

    matches: router({
      list: agentProcedure.query(async ({ ctx }) => {
        return listPropertyMatches(ctx.agentSession.accountRole === "admin" ? null : ctx.agentSession.id);
      }),
      create: agentProcedure
        .input(z.object({
          leadId: z.number().int().positive(),
          propertyIds: z.array(z.number().int().positive()).min(1),
          note: z.string().optional().nullable(),
        }))
        .mutation(async ({ ctx, input }) => {
          const created = [];
          for (const propertyId of input.propertyIds) {
            const match = await createPropertyMatch({
              agentId: ctx.agentSession.id,
              leadId: input.leadId,
              propertyId,
              note: input.note ?? null,
            });
            created.push(match);
          }
          return created;
        }),
      updateStatus: agentProcedure
        .input(z.object({
          id: z.number().int().positive(),
          status: z.enum(["pending", "sent", "interested", "rejected"]),
          note: z.string().optional().nullable(),
        }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getPropertyMatchById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Match not found");
          }
          return updatePropertyMatch(input.id, {
            status: input.status,
            note: input.note ?? existing.note,
          });
        }),
      sendViaWhatsApp: agentProcedure
        .input(z.object({
          matchId: z.number().int().positive(),
          message: z.string().optional(),
        }))
        .mutation(async ({ ctx, input }) => {
          const match = await getPropertyMatchById(input.matchId);
          if (!match || (ctx.agentSession.accountRole !== "admin" && match.agentId !== ctx.agentSession.id)) {
            throw new Error("Match not found");
          }

          const lead = await getCrmLeadById(match.leadId);
          const property = await getPropertyById(match.propertyId);
          if (!lead || !property) {
            throw new Error("Lead or property not found");
          }

          const defaultMessage = `היי ${lead.name}, מצרף לך נכס שעשוי להתאים: ${property.title} ב-${property.address}, מחיר ${property.price.toLocaleString("he-IL")} ₪.`;
          const message = input.message ?? defaultMessage;

          const response = await sendWhatsApp(lead.phone, message, property.featuredImageUrl ?? undefined);
          if (!response.ok) {
            const payload = await response.text().catch(() => "");
            throw new Error(payload || "Failed to send WhatsApp message");
          }

          await updatePropertyMatch(match.id, { status: "sent", sentAt: new Date().toISOString() });
          return { success: true } as const;
        }),
      delete: agentProcedure
        .input(z.object({ id: z.number().int().positive() }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getPropertyMatchById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Match not found");
          }
          await deletePropertyMatch(input.id);
          return { success: true } as const;
        }),
    }),

    marketing: router({
      list: agentProcedure.query(async ({ ctx }) => {
        return listMarketingActions(ctx.agentSession.accountRole === "admin" ? null : ctx.agentSession.id);
      }),
      create: agentProcedure
        .input(marketingActionSchema)
        .mutation(async ({ ctx, input }) => {
          return createMarketingAction({
            agentId: ctx.agentSession.id,
            propertyId: input.propertyId ?? null,
            weekNumber: input.weekNumber,
            year: input.year,
            templateId: input.templateId ?? null,
            customMessage: input.customMessage ?? null,
            marketingFields: input.marketingFields ?? {},
            leadId: input.leadId ?? null,
            actionDate: input.actionDate ?? new Date().toISOString().slice(0, 10),
            maxOffer: input.maxOffer ?? null,
            visitorsCount: input.visitorsCount ?? null,
            targetAudience: input.targetAudience,
            status: input.status,
          });
        }),
      update: agentProcedure
        .input(z.object({
          id: z.number().int().positive(),
          data: marketingActionSchema.partial(),
        }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getMarketingActionById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Marketing action not found");
          }
          return updateMarketingAction(input.id, input.data);
        }),
      getWeeklyData: publicProcedure
        .input(z.object({
          weekNumber: z.number().int().min(1).max(53).optional(),
          year: z.number().int().min(2000).max(3000).optional(),
        }).optional())
        .query(async ({ input }) => {
          return getWeeklyMarketingPayload(input?.weekNumber, input?.year);
        }),
    }),

    templates: router({
      list: agentProcedure.query(async () => {
        return listMessageTemplates();
      }),
      create: agentProcedure
        .input(messageTemplateSchema)
        .mutation(async ({ input }) => {
          return createMessageTemplate({
            name: input.name,
            type: input.type,
            content: input.content,
            imageUrl: input.imageUrl ?? null,
            isActive: input.isActive,
          });
        }),
      update: agentProcedure
        .input(z.object({
          id: z.number().int().positive(),
          data: messageTemplateSchema.partial(),
        }))
        .mutation(async ({ input }) => {
          const existing = await getMessageTemplateById(input.id);
          if (!existing) {
            throw new Error("Template not found");
          }
          return updateMessageTemplate(input.id, input.data);
        }),
      delete: agentProcedure
        .input(z.object({ id: z.number().int().positive() }))
        .mutation(async ({ input }) => {
          const existing = await getMessageTemplateById(input.id);
          if (!existing) {
            throw new Error("Template not found");
          }
          await deleteMessageTemplate(input.id);
          return { success: true } as const;
        }),
      getActive: publicProcedure
        .input(z.object({ type: z.enum(["shabbat", "exclusivity", "followup", "general"]) }))
        .query(async ({ input }) => {
          return getActiveMessageTemplate(input.type);
        }),
    }),

    finance: router({
      list: agentProcedure.query(async ({ ctx }) => {
        return listFinanceEntries(ctx.agentSession.accountRole === "admin" ? null : ctx.agentSession.id);
      }),
      create: agentProcedure
        .input(financeEntrySchema)
        .mutation(async ({ ctx, input }) => {
          return createFinanceEntry({
            agentId: ctx.agentSession.id,
            type: input.type,
            category: input.category,
            amount: input.amount,
            vatAmount: input.vatAmount ?? Math.round(input.amount * 0.18),
            date: input.date,
            description: input.description ?? null,
            propertyId: input.propertyId ?? null,
            leadId: input.leadId ?? null,
          });
        }),
      update: agentProcedure
        .input(z.object({
          id: z.number().int().positive(),
          data: financeEntrySchema.partial(),
        }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getFinanceEntryById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Finance entry not found");
          }
          return updateFinanceEntry(input.id, input.data);
        }),
      delete: agentProcedure
        .input(z.object({ id: z.number().int().positive() }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getFinanceEntryById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Finance entry not found");
          }
          await deleteFinanceEntry(input.id);
          return { success: true } as const;
        }),
      summary: agentProcedure
        .input(z.object({
          month: z.number().int().min(1).max(12).optional(),
          year: z.number().int().min(2000).max(3000).optional(),
        }).optional())
        .query(async ({ ctx, input }) => {
          return summarizeFinanceEntries(ctx.agentSession.accountRole === "admin" ? null : ctx.agentSession.id, input?.month, input?.year);
        }),
    }),

    documents: router({
      list: agentProcedure.query(async ({ ctx }) => {
        return listDocuments(ctx.agentSession.accountRole === "admin" ? null : ctx.agentSession.id);
      }),
      upload: agentProcedure
        .input(documentUploadSchema)
        .mutation(async ({ ctx, input }) => {
          const binary = decodeBase64File(input.dataBase64);
          const upload = await storagePut(
            `team-shay/documents/${ctx.agentSession.id}/${Date.now()}-${slugifyFilename(input.name)}`,
            binary,
            input.mimeType,
          );

          return createDocument({
            agentId: ctx.agentSession.id,
            name: input.name,
            type: input.type,
            url: upload.url,
            leadId: input.leadId ?? null,
            propertyId: input.propertyId ?? null,
            notes: input.notes ?? null,
            folderId: input.folderId ?? null,
            folderName: input.folderName ?? "כל המסמכים",
            fileKey: null,
          });
        }),
      delete: agentProcedure
        .input(z.object({ id: z.number().int().positive() }))
        .mutation(async ({ ctx, input }) => {
          const existing = await getDocumentById(input.id);
          if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) {
            throw new Error("Document not found");
          }
          await deleteDocument(input.id);
          return { success: true } as const;
      }),
    }),

    meetings: router({
      list: agentProcedure.query(async ({ ctx }) => {
        return listMeetings(ctx.agentSession.accountRole === "admin" ? null : ctx.agentSession.id);
      }),
      create: agentProcedure.input(meetingSchema).mutation(async ({ ctx, input }) => {
        return createMeeting({
          agentId: ctx.agentSession.id,
          leadId: input.leadId ?? null,
          title: input.title,
          date: input.date,
          time: input.time ?? null,
          notes: input.notes ?? null,
        });
      }),
      update: agentProcedure.input(z.object({ id: z.number().int().positive(), data: meetingSchema.partial() })).mutation(async ({ ctx, input }) => {
        const existing = await getMeetingById(input.id);
        if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) throw new Error("Meeting not found");
        return updateMeeting(input.id, input.data);
      }),
      delete: agentProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
        const existing = await getMeetingById(input.id);
        if (!existing || (ctx.agentSession.accountRole !== "admin" && existing.agentId !== ctx.agentSession.id)) throw new Error("Meeting not found");
        await deleteMeeting(input.id);
        return { success: true } as const;
      }),
    }),

    activity: router({
      list: agentProcedure.query(async ({ ctx }) => {
        return listActivityLog(ctx.agentSession.accountRole === "admin" ? null : ctx.agentSession.id);
      }),
      adjust: agentProcedure.input(z.object({
        activityType: activityTypeSchema,
        date: z.string().min(1),
        delta: z.number().int().min(-1).max(1),
      })).mutation(async ({ ctx, input }) => {
        return adjustActivityLog(ctx.agentSession.id, input.activityType, input.date, input.delta);
      }),
    }),
  }),
});

export type AppRouter = typeof appRouter;
