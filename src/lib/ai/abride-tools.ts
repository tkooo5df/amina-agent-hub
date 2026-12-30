import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import {
  fetchAbrideOverview,
  getAbrideAppConfig,
  listAbrideAdminLogs,
  listAbrideBookings,
  listAbrideRideRequests,
  listAbrideTrips,
  mutateAbrideBooking,
  mutateAbrideTrip,
  mutateAbrideUser,
  searchAbrideUsers,
  sendAbrideNotification,
  updateAbrideAppConfig
} from '@/lib/abride/abride-client';

export interface AbrideToolSetContext {
  actor?: string;
}

export function createAbrideToolSet(getCtx: () => AbrideToolSetContext = () => ({})) {
  return {
    abrideGetOverview: tool({
      description:
        'Get live 24/7 cloud statistics from the abride VTC app Supabase database (users, drivers online, unverified drivers, suspended users, passengers, vehicles, active trips, bookings today/pending, searching ride requests, notifications count, and app_config).',
      inputSchema: z.object({}),
      execute: async () => fetchAbrideOverview()
    }),

    abrideSearchUsers: tool({
      description:
        'Search abride users (drivers, passengers, admins) by name, email, phone, wilaya, or license plate. Can filter online drivers, unverified drivers, or suspended accounts.',
      inputSchema: z.object({
        query: z.string().optional(),
        role: z.enum(['driver', 'passenger', 'admin', 'all']).default('all'),
        onlyOnlineDrivers: z.boolean().optional(),
        onlyUnverifiedDrivers: z.boolean().optional(),
        onlySuspended: z.boolean().optional(),
        limit: z.number().int().min(1).max(50).default(15)
      }),
      execute: async (params) => searchAbrideUsers(params)
    }),

    abrideManageUserOrDriver: tool({
      description:
        'Verify/unverify, suspend/unsuspend, or activate/deactivate an abride user or driver by user UUID. Always confirm with Boss Amine before suspending someone unless he explicitly commanded it.',
      inputSchema: z.object({
        userId: z.string().min(4),
        action: z.enum([
          'verify',
          'unverify',
          'suspend',
          'unsuspend',
          'activate_driver',
          'deactivate_driver'
        ]),
        reason: z.string().optional()
      }),
      execute: async (params) =>
        mutateAbrideUser({
          ...params,
          actor: getCtx().actor || 'amina'
        })
    }),

    abrideListTrips: tool({
      description:
        'List abride trips filtered by status (active, scheduled, completed, cancelled), origin wilaya, destination wilaya, or departure date (YYYY-MM-DD).',
      inputSchema: z.object({
        status: z.string().optional(),
        fromWilaya: z.string().optional(),
        toWilaya: z.string().optional(),
        date: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(15)
      }),
      execute: async (params) => listAbrideTrips(params)
    }),

    abrideManageTrip: tool({
      description:
        'Update an abride trip status (e.g. active, cancelled, completed), price per seat (DZD), available seats, or cancellation reason.',
      inputSchema: z.object({
        tripId: z.string().min(4),
        status: z.string().optional(),
        pricePerSeat: z.number().nonnegative().optional(),
        availableSeats: z.number().int().nonnegative().optional(),
        cancellationReason: z.string().optional()
      }),
      execute: async (params) =>
        mutateAbrideTrip({
          ...params,
          actor: getCtx().actor || 'amina'
        })
    }),

    abrideListBookings: tool({
      description: 'List abride passenger bookings filtered by status (pending, confirmed, completed, cancelled) or tripId.',
      inputSchema: z.object({
        status: z.string().optional(),
        tripId: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(15)
      }),
      execute: async (params) => listAbrideBookings(params)
    }),

    abrideManageBooking: tool({
      description: 'Update an abride booking status (e.g. confirmed, cancelled, completed) with an optional cancellation reason.',
      inputSchema: z.object({
        bookingId: z.string().min(4),
        status: z.string().min(2),
        cancellationReason: z.string().optional()
      }),
      execute: async (params) =>
        mutateAbrideBooking({
          ...params,
          actor: getCtx().actor || 'amina'
        })
    }),

    abrideListRideRequests: tool({
      description: 'List passenger ride requests (demand radar) in abride filtered by status, origin wilaya, or destination wilaya.',
      inputSchema: z.object({
        status: z.string().optional(),
        originWilaya: z.string().optional(),
        destinationWilaya: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(15)
      }),
      execute: async (params) => listAbrideRideRequests(params)
    }),

    abrideSendNotification: tool({
      description:
        'Send an in-app notification inside abride to a single user UUID OR a role group (driver, passenger, all; capped safely). Always confirm wording before broadcasting to multiple users unless explicitly approved.',
      inputSchema: z.object({
        userId: z.string().optional(),
        roleTarget: z.enum(['all', 'driver', 'passenger']).optional(),
        title: z.string().min(2),
        message: z.string().min(2),
        type: z.string().default('info'),
        category: z.string().default('system'),
        priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
        maxRecipients: z.number().int().min(1).max(200).default(50)
      }),
      execute: async (params) =>
        sendAbrideNotification({
          ...params,
          actor: getCtx().actor || 'amina'
        })
    }),

    abrideGetAppConfig: tool({
      description: 'Read abride live app_config settings (such as min_supported_version and polling intervals).',
      inputSchema: z.object({}),
      execute: async () => getAbrideAppConfig()
    }),

    abrideUpdateAppConfig: tool({
      description:
        'Update an abride app_config entry (e.g. min_supported_version or polling). Only call when Boss Amine explicitly approves the config change.',
      inputSchema: z.object({
        key: z.string().min(2),
        value: z.record(z.string(), z.unknown())
      }),
      execute: async ({ key, value }) =>
        updateAbrideAppConfig({
          key,
          value,
          actor: getCtx().actor || 'amina'
        })
    }),

    abrideGetAdminLogs: tool({
      description: 'Read recent abride admin_logs entries for auditing and troubleshooting.',
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(20)
      }),
      execute: async ({ limit }) => listAbrideAdminLogs(limit)
    })
  };
}
