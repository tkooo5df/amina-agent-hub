export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type TourismLocale = 'ar' | 'fr' | 'en';

export type AdminCreatableKind =
  | 'accommodation'
  | 'activity'
  | 'dish'
  | 'route'
  | 'article';

export type ContentStatus = 'draft' | 'published' | 'archived';

export type ServiceType = 'accommodation' | 'activity' | 'dish' | 'route';
