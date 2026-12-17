export interface BusinessScheduleLike {
  isActive?: boolean;
  isOpen?: boolean | null;
  openTime?: string | null;
  closeTime?: string | null;
}

export const DEFAULT_OPEN_TIME = '08:00 AM';
export const DEFAULT_CLOSE_TIME = '10:00 PM';

/**
 * Convierte horas en formato 12h ("08:00 AM", "10:30 pm") o 24h ("08:00", "22:30")
 * a minutos transcurridos desde las 00:00 (0..1439).
 */
export const parseTimeToMinutes = (raw?: string | null): number | null => {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/\./g, '');
  const match = cleaned.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/);
  if (!match) return null;

  let hours = parseInt(match[1], 10);
  const minutes = match[2] ? parseInt(match[2], 10) : 0;
  const meridiem = match[3];

  if (isNaN(hours) || isNaN(minutes) || minutes < 0 || minutes > 59) return null;

  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'AM') {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
  } else if (hours < 0 || hours > 23) {
    return null;
  }

  return hours * 60 + minutes;
};

export const getBusinessScheduleLabel = (business?: BusinessScheduleLike | null): string => {
  if (business?.openTime && business?.closeTime) {
    return `${business.openTime} - ${business.closeTime}`;
  }
  return `${DEFAULT_OPEN_TIME} - ${DEFAULT_CLOSE_TIME}`;
};

export const isWithinBusinessHours = (
  openTime?: string | null,
  closeTime?: string | null,
  now: Date = new Date()
): boolean => {
  const openMin = parseTimeToMinutes(openTime || DEFAULT_OPEN_TIME);
  const closeMin = parseTimeToMinutes(closeTime || DEFAULT_CLOSE_TIME);
  if (openMin === null || closeMin === null) return true;
  if (openMin === closeMin) return true; // 24 horas

  const currentMin = now.getHours() * 60 + now.getMinutes();

  // Horario normal en el mismo día (ej: 08:00 AM - 10:00 PM)
  if (openMin < closeMin) {
    return currentMin >= openMin && currentMin < closeMin;
  }

  // Horario nocturno que cruza medianoche (ej: 06:00 PM - 02:00 AM)
  return currentMin >= openMin || currentMin < closeMin;
};

/**
 * Determina si una tienda está realmente abierta en este instante:
 * 1. Si está suspendida (`isActive === false`) -> cerrada.
 * 2. Si fue cerrada manualmente (`isOpen === false`) -> cerrada.
 * 3. Si está habilitada (`isOpen === true`) o el servidor no envía `isOpen` (`undefined`/`null`):
 *    evalúa el horario real (`openTime` - `closeTime`) contra la hora actual del dispositivo.
 */
export const isBusinessOpenNow = (
  business?: BusinessScheduleLike | null,
  now: Date = new Date()
): boolean => {
  if (!business) return false;
  if (business.isActive === false) return false;
  if (business.isOpen === false) return false;

  const hasExplicitSchedule = Boolean(business.openTime && business.closeTime);
  if (hasExplicitSchedule) {
    return isWithinBusinessHours(business.openTime, business.closeTime, now);
  }

  if (business.isOpen === true) {
    return true;
  }

  return isWithinBusinessHours(DEFAULT_OPEN_TIME, DEFAULT_CLOSE_TIME, now);
};

export const getBusinessStatusText = (
  business?: BusinessScheduleLike | null,
  now: Date = new Date()
): string => {
  const schedule = getBusinessScheduleLabel(business);
  if (isBusinessOpenNow(business, now)) {
    return `Abierto • ${schedule}`;
  }
  if (business?.isOpen === false && isWithinBusinessHours(business.openTime, business.closeTime, now)) {
    return `Cerrado temporalmente • Horario: ${schedule}`;
  }
  return `Cerrado • Horario: ${schedule}`;
};
