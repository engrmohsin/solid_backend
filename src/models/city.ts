import mongoose, { Schema, Document } from 'mongoose';

export interface ICity extends Document {
  city: string;
  city_ascii: string;
  state_id: string;
  state_name: string;
  county_name: string;
  lat: number;
  lng: number;
  timezone: string;
}

const CitySchema = new Schema<ICity>({
  city: String,
  city_ascii: String,
  state_id: String,
  state_name: String,
  county_name: String,
  lat: Number,
  lng: Number,
  timezone: String,
});

export const City = mongoose.model<ICity>('us_cities', CitySchema);
