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

/** Site layout from the 2D site workspace (/projects/:id/site). Outlines are lat/lng; figures are computed, never typed in. */
export interface SiteLayout {
  roof: { lat: number; lng: number }[]
  obstacles: { lat: number; lng: number }[][]
  roofSource: 'osm' | 'google_solar' | 'drawn'
  setbackM: number
  module: { wp: number; lengthM: number; widthM: number; portrait: boolean }
  tiltDeg: number
  /** Row direction as a compass bearing (degrees clockwise from north). */
  rowBearingDeg: number
  /** Panel facing, degrees from south, positive west (PVGIS convention). */
  azimuthDeg: number
  results?: { roofAreaM2: number; usableAreaM2: number; panelCount: number; dcKWp: number; annualKWh?: number; specificYield?: number; yieldSource?: 'pvgis' | 'clear-sky'; computedAt: string }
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
  createdAt: string
  updatedAt: string
}

export type CustomerInput = Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>
export type ProjectInput = Omit<Project, 'id' | 'code' | 'createdAt' | 'updatedAt' | 'design' | 'summary' | 'site'>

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
