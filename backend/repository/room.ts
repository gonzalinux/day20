export interface Room {
  id: string;
  name: string;
  description: string;
  password: string;
  magicToken: string;
  createdAt?: Date;
  updatedAt?: Date;
  duration: SessionDuration;
  defaultAvailability: WeeklyAvailability;
  timezone: string;
  source?: RoomSource;
  sourceOther?: string;
}

export const ROOM_SOURCES = ["search", "reddit", "discord", "friend", "ai", "other"] as const;
export type RoomSource = (typeof ROOM_SOURCES)[number];

export interface SessionDuration {
  min: number;
  max: number;
}

export interface TimeSelection {
  start: { hour: number; minute: number };
  end: { hour: number; minute: number };
}

export interface WeeklyAvailability {
  monday: TimeSelection[];
  tuesday: TimeSelection[];
  wednesday: TimeSelection[];
  thursday: TimeSelection[];
  friday: TimeSelection[];
  saturday: TimeSelection[];
  sunday: TimeSelection[];
}
