import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { parseAlgerianDzdPrice } from '@/lib/tourism/price-parser';
import {
  expandStagedImageUrls,
  prepareCreateListingExecution,
  resolveListingPriceDzd
} from '@/lib/tourism/listing-preflight';
import {
  getTelegramSession,
  recordFreshUploadedPhotoBatch,
  saveTelegramSession
} from '@/lib/telegram/session-store';

describe('Algerian Darija / centimes price parsing', () => {
  it('converts Algerian centimes "ألف" and "مليون" accurately into DZD', () => {
    expect(parseAlgerianDzdPrice('800 ألف')).toMatchObject({ dzd: 8000, unitDetected: 'centimes_alf' });
    expect(parseAlgerianDzdPrice('ثمانمية ألف')).toMatchObject({ dzd: 8000, unitDetected: 'centimes_alf' });
    expect(parseAlgerianDzdPrice('نص مليون')).toMatchObject({ dzd: 5000, unitDetected: 'centimes_million' });
    expect(parseAlgerianDzdPrice('مليون')).toMatchObject({ dzd: 10000, unitDetected: 'centimes_million' });
    expect(parseAlgerianDzdPrice('مليون ونص')).toMatchObject({ dzd: 15000, unitDetected: 'centimes_million' });
    expect(parseAlgerianDzdPrice('مليون و 200')).toMatchObject({ dzd: 12000, unitDetected: 'centimes_million' });
    expect(parseAlgerianDzdPrice('مليونين')).toMatchObject({ dzd: 20000, unitDetected: 'centimes_million' });
    expect(parseAlgerianDzdPrice('6 آلاف دينار')).toMatchObject({ dzd: 6000, unitDetected: 'dzd' });
    expect(parseAlgerianDzdPrice('9500 DA')).toMatchObject({ dzd: 9500, unitDetected: 'dzd' });
  });

  it('prefers raw priceText over mistaken LLM 1000x numeric conversion', () => {
    expect(resolveListingPriceDzd(800000, '800 ألف')).toMatchObject({ dzd: 8000 });
    expect(resolveListingPriceDzd(1000000, 'مليون')).toMatchObject({ dzd: 10000 });
    expect(resolveListingPriceDzd(8500, undefined)).toMatchObject({ dzd: 8500 });
  });
});

describe('Multi-photo album batching and staged image expansion', () => {
  const albumUrls = [
    'https://res.cloudinary.com/demo/image/upload/v1/stay-1.jpg',
    'https://res.cloudinary.com/demo/image/upload/v1/stay-2.jpg',
    'https://res.cloudinary.com/demo/image/upload/v1/stay-3.jpg',
    'https://res.cloudinary.com/demo/image/upload/v1/stay-4.jpg',
    'https://res.cloudinary.com/demo/image/upload/v1/stay-5.jpg'
  ];

  it('expands a single LLM-truncated staged URL to ALL 5 staged album URLs in exact order', () => {
    const result = expandStagedImageUrls([albumUrls[0]], albumUrls);
    expect(result.expandedFromStaged).toBe(true);
    expect(result.urls).toEqual(albumUrls);
  });

  it('uses all staged photos when imageUrls was omitted by the tool call', () => {
    const result = expandStagedImageUrls(undefined, albumUrls);
    expect(result.expandedFromStaged).toBe(true);
    expect(result.urls).toEqual(albumUrls);
  });

  it('does NOT pollute pure web/AI-searched URLs with unrelated staged photos', () => {
    const webUrl = 'https://images.unsplash.com/photo-12345.jpg';
    const result = expandStagedImageUrls([webUrl], albumUrls);
    expect(result.expandedFromStaged).toBe(false);
    expect(result.urls).toEqual([webUrl]);
  });
});

describe('Telegram session fresh photo batch replacement', () => {
  const chatId = 99887766;

  beforeEach(() => {
    saveTelegramSession(
      chatId,
      { uploadedPhotos: [], latestPhotoBatch: [], latestPhotoBatchAt: undefined },
      'default'
    );
  });

  it('replaces stale leftover photos from an older listing when a fresh album arrives', () => {
    saveTelegramSession(
      chatId,
      {
        uploadedPhotos: ['https://res.cloudinary.com/demo/image/upload/v1/old-listing.jpg'],
        latestPhotoBatchAt: new Date(Date.now() - 25 * 60 * 1000).toISOString()
      },
      'default'
    );

    const newAlbum = [
      'https://res.cloudinary.com/demo/image/upload/v2/new-1.jpg',
      'https://res.cloudinary.com/demo/image/upload/v2/new-2.jpg',
      'https://res.cloudinary.com/demo/image/upload/v2/new-3.jpg'
    ];
    const stored = recordFreshUploadedPhotoBatch(chatId, newAlbum, { botKey: 'default' });
    expect(stored).toEqual(newAlbum);
    expect(getTelegramSession(chatId, 'default').uploadedPhotos).toEqual(newAlbum);
  });

  it('merges same-turn uploads when replaceStale is false without keeping old stale photos', () => {
    const first = ['https://res.cloudinary.com/demo/image/upload/v2/a.jpg'];
    const second = ['https://res.cloudinary.com/demo/image/upload/v2/b.jpg'];

    recordFreshUploadedPhotoBatch(chatId, first, { botKey: 'default', replaceStale: true });
    const merged = recordFreshUploadedPhotoBatch(chatId, second, { botKey: 'default', replaceStale: false });
    expect(merged).toEqual([...first, ...second]);
  });
});

describe('Missing-field questioning and preflight validation before creating listing', () => {
  const staged = [
    'https://res.cloudinary.com/demo/image/upload/v3/p1.jpg',
    'https://res.cloudinary.com/demo/image/upload/v3/p2.jpg',
    'https://res.cloudinary.com/demo/image/upload/v3/p3.jpg',
    'https://res.cloudinary.com/demo/image/upload/v3/p4.jpg'
  ];

  it('pauses with needsClarification=true and asks Arabic questions when core accommodation fields are missing', () => {
    const out = prepareCreateListingExecution(
      {
        kind: 'accommodation',
        title: 'دار قصر غرداية',
        priceText: '800 ألف'
      },
      staged
    );

    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.needsClarification).toBe(true);
      expect(out.stagedImagesCount).toBe(4);
      expect(out.resolvedPriceDzd).toBe(8000);
      expect(out.missingFields).toEqual(
        expect.arrayContaining(['locationOrKsar', 'stayType', 'bedroomsAndMaxGuests', 'commissionValue'])
      );
      expect(out.questionsAr.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('rejects creating an accommodation without a valid price even when autoFillDefaults=true', () => {
    const out = prepareCreateListingExecution(
      {
        kind: 'accommodation',
        title: 'دار بدون سعر',
        autoFillDefaults: true
      },
      staged
    );

    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.needsClarification).toBe(true);
      expect(out.missingFields).toContain('priceDzd');
    }
  });

  it('builds complete create payload attaching ALL staged photos and converted Darija price & commission', () => {
    const out = prepareCreateListingExecution(
      {
        kind: 'accommodation',
        title: 'دار بني يزقن التقليدية',
        locationName: 'Beni Isguen',
        ksarName: 'قصر بني يزقن',
        stayType: 'traditional_house',
        bedrooms: 3,
        maxGuests: 6,
        priceText: 'مليون ونص',
        commissionText: '200 ألف',
        imageUrls: [staged[0]]
      },
      staged
    );

    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.expandedFromStaged).toBe(true);
      expect(out.resolvedPriceDzd).toBe(15000);
      expect(out.resolvedCommissionDzd).toBe(2000);
      expect(out.payload.priceDzd).toBe(15000);
      expect(out.payload.commissionValue).toBe(2000);
      expect(out.payload.imageUrls).toEqual(staged);
    }
  });
});
