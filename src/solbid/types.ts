// SOLBID Solar Designer — customer and project records.
// Money is in the smallest currency unit (paise for INR) to avoid floating-point drift.

export type SiteType = 'rcc_roof' | 'industrial_shed' | 'ground_mount'
export type ProjectStatus = 'lead' | 'survey' | 'design' | 'proposal' | 'won' | 'lost'

export const SITE_TYPES: Record<SiteType, string> = {
  rcc_roof: 'RCC rooftop',
  industrial_shed: 'Industrial shed',
  ground_mount: 'Ground-mounted',
}
export const PROJECT_STATUSES: Record<ProjectStatus, string> = {
  lead: 'Lead',
  survey: 'Site survey',
  design: 'Design',
  proposal: 'Proposal',
  won: 'Won',
  lost: 'Lost',
}
export const STATUS_ORDER: ProjectStatus[] = ['lead', 'survey', 'design', 'proposal', 'won', 'lost']

export interface Customer {
  id: string
  name: string
  company?: string
  phone?: string
  email?: string
  address?: string
  city?: string
  state?: string
  notes?: string
  createdAt: string
  updatedAt: string
}

/** Results the designer reports back, recorded only when an analysis has actually run. */
export interface DesignSummary {
  panelCount?: number
  systemKWp?: number
  annualKWh?: number
  analysedAt?: string
}

export type { SiteLayout } from './site/model'
import type { SiteLayout } from './site/model'

/** A saved version of a project's design (site layout + 3D design), created with "Save as new version". */
export interface ProjectRevision { rev: number; note?: string; savedAt: string; site?: SiteLayout; design?: Record<string, unknown>; summary?: DesignSummary }

/** Solar module in the equipment library. Entries marked illustrative are not product data until verified. */
export type ModuleTechnology = 'mono_perc' | 'topcon' | 'hjt' | 'bifacial_topcon' | 'polycrystalline' | 'thin_film' | 'other'
export const MODULE_TECH: Record<ModuleTechnology, string> = { mono_perc: 'Mono PERC', topcon: 'TOPCon', hjt: 'HJT', bifacial_topcon: 'Bifacial TOPCon', polycrystalline: 'Polycrystalline', thin_film: 'Thin film', other: 'Other' }
export interface ModuleRecord {
  id: string
  manufacturer: string
  model: string
  wp: number
  lengthM: number
  widthM: number
  efficiencyPct?: number
  technology: ModuleTechnology
  weightKg?: number
  dcr: 'dcr' | 'non_dcr' | 'unknown'   // Domestic Content Requirement (India: needed for PM Surya Ghar / CPSU subsidy schemes)
  datasheet?: { name: string; size: number; dataUrl: string }
  illustrative: boolean                // sample entry, not taken from a manufacturer datasheet
  verified: boolean                    // the user checked the values against the datasheet
  createdAt: string
  updatedAt: string
}
export type ModuleInput = Omit<ModuleRecord, 'id' | 'createdAt' | 'updatedAt'>
export function validateModule(m: Partial<ModuleInput>): Record<string, string> {
  const e: Record<string, string> = {}
  if (!m.manufacturer?.trim()) e.manufacturer = 'Enter the manufacturer'
  if (!m.model?.trim()) e.model = 'Enter the model number'
  if (!(m.wp! >= 10 && m.wp! <= 1000)) e.wp = 'Wattage must be 10–1000 Wp'
  if (!(m.lengthM! >= 0.3 && m.lengthM! <= 3.5)) e.lengthM = 'Length must be 0.3–3.5 m'
  if (!(m.widthM! >= 0.2 && m.widthM! <= 2)) e.widthM = 'Width must be 0.2–2 m'
  if (m.efficiencyPct != null && !(m.efficiencyPct > 0 && m.efficiencyPct < 35)) e.efficiencyPct = 'Efficiency must be under 35 %'
  if (m.datasheet && m.datasheet.size > 2_000_000) e.datasheet = 'Datasheet must be under 2 MB (stored on this device)'
  return e
}

export interface Project {
  id: string
  code: string
  customerId: string
  name: string
  siteType: SiteType
  status: ProjectStatus
  address?: string
  latitude?: number
  longitude?: number
  /** Customer's target capacity in kWp (what they asked for), not the designed figure. */
  targetKWp?: number
  /** Grid tariff in paise per kWh, from the customer's bill. */
  tariffPaisePerKWh?: number
  monthlyUnitsKWh?: number
  notes?: string
  /** Snapshot from the existing designer's serializeConfig(); undefined until the design is opened once. */
  design?: Record<string, unknown>
  summary?: DesignSummary
  site?: SiteLayout
  /** Current design revision number (1 = first). */
  revision?: number
  revisions?: ProjectRevision[]
  createdAt: string
  updatedAt: string
}

export type CustomerInput = Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>
export type ProjectInput = Omit<Project, 'id' | 'code' | 'createdAt' | 'updatedAt' | 'design' | 'summary' | 'site' | 'revision' | 'revisions'>

/** Validation shared by the forms and the repository; returns field → message. */
export function validateCustomer(c: Partial<CustomerInput>): Record<string, string> {
  const e: Record<string, string> = {}
  if (!c.name || c.name.trim().length < 2) e.name = 'Enter the customer name'
  if (c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)) e.email = 'Enter a valid email'
  if (c.phone && !/^[+\d][\d\s-]{7,18}$/.test(c.phone)) e.phone = 'Enter a valid phone number'
  return e
}
export function validateProject(p: Partial<ProjectInput>): Record<string, string> {
  const e: Record<string, string> = {}
  if (!p.customerId) e.customerId = 'Choose a customer'
  if (!p.name || p.name.trim().length < 3) e.name = 'Enter a project name'
  if (!p.siteType || !(p.siteType in SITE_TYPES)) e.siteType = 'Choose the site type'
  if (p.latitude != null && (p.latitude < -90 || p.latitude > 90)) e.latitude = 'Latitude must be between −90 and 90'
  if (p.longitude != null && (p.longitude < -180 || p.longitude > 180)) e.longitude = 'Longitude must be between −180 and 180'
  if ((p.latitude == null) !== (p.longitude == null)) e.latitude = 'Enter both latitude and longitude, or neither'
  if (p.targetKWp != null && !(p.targetKWp > 0)) e.targetKWp = 'Capacity must be more than 0'
  if (p.tariffPaisePerKWh != null && p.tariffPaisePerKWh < 0) e.tariffPaisePerKWh = 'Tariff cannot be negative'
  return e
}
