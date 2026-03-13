#!/usr/bin/env node

/**
 * Tesla MCP Server
 * A Model Context Protocol server that connects to the Tesla Fleet API
 * and allows controlling Tesla vehicles through AI assistants.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import teslaService, { Vehicle } from "./teslaService.js";

/**
 * Cache for Tesla vehicles to avoid repeated API calls
 */
let vehiclesCache: Vehicle[] = [];
let lastVehicleFetch: number = 0;
const CACHE_TTL = 60000; // 1 minute

/**
 * Check if vehicles cache needs refreshing and update if necessary
 */
async function getVehicles(forceRefresh = false): Promise<Vehicle[]> {
  const now = Date.now();

  if (forceRefresh || vehiclesCache.length === 0 || (now - lastVehicleFetch) > CACHE_TTL) {
    try {
      vehiclesCache = await teslaService.getVehicles();
      lastVehicleFetch = now;
    } catch (error) {
      console.error("Error fetching vehicles:", error);
      // Return empty array if error, but don't update last fetch time
      if (vehiclesCache.length === 0) {
        return [];
      }
    }
  }

  return vehiclesCache;
}

/**
 * Resolve a vehicle identifier to a Vehicle object.
 * Supports: exact id, vehicle_id, VIN, display_name, or 1-based numeric index.
 */
async function resolveVehicle(vehicleRef: string): Promise<Vehicle> {
  const vehicles = await getVehicles();
  if (vehicles.length === 0) throw new Error("No vehicles found on this account");

  // Try exact match on id, vehicle_id, VIN, display_name
  const match = vehicles.find(v =>
    String(v.id) === vehicleRef ||
    String(v.vehicle_id) === vehicleRef ||
    String(v.vin) === vehicleRef ||
    (v.display_name && v.display_name.toLowerCase() === vehicleRef.toLowerCase())
  );
  if (match) return match;

  // Try as 1-based index (e.g. "1" = first vehicle)
  const idx = parseInt(vehicleRef, 10);
  if (!isNaN(idx) && idx >= 1 && idx <= vehicles.length) {
    return vehicles[idx - 1];
  }

  // List what's available
  const available = vehicles.map((v, i) => `  ${i + 1}. id=${v.id}, vin=${v.vin}, name=${v.display_name}`).join('\n');
  throw new Error(`Vehicle "${vehicleRef}" not found. Available vehicles:\n${available}`);
}

/**
 * Create an MCP server with capabilities for resources (to list/view vehicles),
 * tools (to control vehicles), and prompts.
 */
const server = new Server(
  {
    name: "tesla-mcp-server",
    version: "0.1.0",
  },
  {
    capabilities: {
      resources: {},
      tools: {},
      prompts: {},
    },
  }
);

/**
 * Handler for listing available vehicles as resources.
 * Each vehicle is exposed as a resource with:
 * - A tesla:// URI scheme
 * - JSON MIME type
 * - Vehicle display name and VIN
 */
server.setRequestHandler(ListResourcesRequestSchema, async () => {
  const vehicles = await getVehicles();

  return {
    resources: vehicles.map((vehicle) => ({
      uri: `tesla://${vehicle.id}`,
      mimeType: "application/json",
      name: vehicle.display_name || `Tesla (${vehicle.vin})`,
      description: `Tesla vehicle: ${vehicle.display_name || 'Unknown'} (VIN: ${vehicle.vin})`
    }))
  };
});

/**
 * Handler for reading the details of a specific vehicle.
 * Takes a tesla:// URI and returns the vehicle data as JSON.
 */
server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const url = new URL(request.params.uri);
  const vehicleId = url.hostname;
  const vehicles = await getVehicles();

  const vehicle = vehicles.find(v => v.id === vehicleId);

  if (!vehicle) {
    throw new Error(`Vehicle ${vehicleId} not found`);
  }

  return {
    contents: [{
      uri: request.params.uri,
      mimeType: "application/json",
      text: JSON.stringify(vehicle, null, 2)
    }]
  };
});

/**
 * Handler that lists available tools.
 */
server.setRequestHandler(ListToolsRequestSchema, async () => {
  const vehicles = await getVehicles();

  if (vehicles.length === 0) {
    return {
      tools: []
    };
  }

  return {
    tools: [
      {
        name: "wake_up",
        description: "Wake up your Tesla vehicle from sleep mode",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: {
              type: "string",
              description: "Tag of the vehicle to wake up (can be id, vehicle_id, or vin)"
            }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "honk_horn",
        description: "Honk the Tesla horn",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "flash_lights",
        description: "Flash the Tesla headlights",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "door_lock",
        description: "Lock the Tesla doors",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "door_unlock",
        description: "Unlock the Tesla doors",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "actuate_trunk",
        description: "Open or close the trunk",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" },
            which_trunk: { type: "string", description: "'front' or 'rear'", enum: ["front", "rear"] }
          },
          required: ["vehicle_id", "which_trunk"]
        }
      },
      {
        name: "set_charge_limit",
        description: "Set the battery charge limit",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" },
            percent: { type: "number", description: "Charge limit percentage (e.g. 80)" }
          },
          required: ["vehicle_id", "percent"]
        }
      },
      {
        name: "set_temps",
        description: "Set the climate control temperatures",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" },
            driver_temp: { type: "number", description: "Driver temperature in Celsius" },
            passenger_temp: { type: "number", description: "Passenger temperature in Celsius" }
          },
          required: ["vehicle_id", "driver_temp", "passenger_temp"]
        }
      },
      {
        name: "charge_port_door_open",
        description: "Open the charge port door",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "charge_port_door_close",
        description: "Close the charge port door",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      // ── Climate Commands ──────────────────────────────────────
      {
        name: "climate_on",
        description: "Turn on climate control (preconditioning)",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "climate_off",
        description: "Turn off climate control",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "seat_heater",
        description: "Set seat heater level for a specific seat",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" },
            position: { type: "number", description: "Seat position: 0=driver, 1=passenger, 2=rear-left, 4=rear-center, 5=rear-right" },
            level: { type: "number", description: "Heat level: 0=off, 1=low, 2=medium, 3=high" }
          },
          required: ["vehicle_id", "position", "level"]
        }
      },
      {
        name: "steering_wheel_heater",
        description: "Turn steering wheel heater on or off",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" },
            state: { type: "string", description: "'on' or 'off'", enum: ["on", "off"] }
          },
          required: ["vehicle_id", "state"]
        }
      },
      {
        name: "auto_seat_and_climate",
        description: "Turn on automatic seat heating and HVAC",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      // ── Charging Commands ────────────────────────────────────
      {
        name: "charge_start",
        description: "Start charging the vehicle",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "charge_stop",
        description: "Stop charging the vehicle",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "set_charging_amps",
        description: "Set the charging current in amps",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" },
            amps: { type: "number", description: "Charging current in amps" }
          },
          required: ["vehicle_id", "amps"]
        }
      },
      // ── Security Commands ────────────────────────────────────
      {
        name: "set_sentry_mode",
        description: "Enable or disable Sentry Mode",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" },
            state: { type: "string", description: "'on' or 'off'", enum: ["on", "off"] }
          },
          required: ["vehicle_id", "state"]
        }
      },
      {
        name: "valet_mode_on",
        description: "Enable valet mode",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "valet_mode_off",
        description: "Disable valet mode",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      // ── Windows Commands ─────────────────────────────────────
      {
        name: "windows_vent",
        description: "Vent all windows",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "windows_close",
        description: "Close all windows",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      // ── Media Commands ───────────────────────────────────────
      {
        name: "media_toggle_playback",
        description: "Toggle media play/pause",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "media_next_track",
        description: "Skip to next media track",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "media_prev_track",
        description: "Go to previous media track",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "media_volume_up",
        description: "Increase media volume",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "media_volume_down",
        description: "Decrease media volume",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "media_set_volume",
        description: "Set media volume to a specific level",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" },
            volume: { type: "number", description: "Volume level (0.0 to 11.0)" }
          },
          required: ["vehicle_id", "volume"]
        }
      },
      // ── Drive Commands ───────────────────────────────────────
      {
        name: "remote_start_drive",
        description: "Remote start the vehicle for keyless driving",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      // ── Software Commands ────────────────────────────────────
      {
        name: "schedule_software_update",
        description: "Schedule a software update to install after a delay",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" },
            delay_seconds: { type: "number", description: "Seconds to wait before starting the update" }
          },
          required: ["vehicle_id", "delay_seconds"]
        }
      },
      {
        name: "cancel_software_update",
        description: "Cancel a pending software update",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      // ── Trunk Commands (explicit open/close) ─────────────────
      {
        name: "trunk_open",
        description: "Open the rear trunk",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "trunk_close",
        description: "Close the rear trunk (only works on certain vehicle types)",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      // ── Data Queries ─────────────────────────────────────────
      {
        name: "get_drive_state",
        description: "Get vehicle location, speed, heading, and GPS data",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: { type: "string", description: "Tag of the vehicle" }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "refresh_vehicles",
        description: "Refresh the list of Tesla vehicles",
        inputSchema: {
          type: "object",
          properties: {
            random_string: {
              type: "string",
              description: "Dummy parameter for no-parameter tools"
            }
          },
          required: ["random_string"]
        }
      },
      {
        name: "debug_vehicles",
        description: "Show debug information about available vehicles",
        inputSchema: {
          type: "object",
          properties: {
            random_string: {
              type: "string",
              description: "Dummy parameter for no-parameter tools"
            }
          },
          required: ["random_string"]
        }
      },
      {
        name: "get_vehicle_data",
        description: "Get comprehensive data about a vehicle (all states including charge, climate, vehicle, drive, gui config)",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: {
              type: "string",
              description: "Tag of the vehicle to get data for (can be id, vehicle_id, or vin)"
            }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "get_charge_state",
        description: "Get battery level and charging information",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: {
              type: "string",
              description: "Tag of the vehicle to get charge state for"
            }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "get_climate_state",
        description: "Get inside/outside temperatures and climate settings",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: {
              type: "string",
              description: "Tag of the vehicle to get climate state for"
            }
          },
          required: ["vehicle_id"]
        }
      },
      {
        name: "get_vehicle_state",
        description: "Get door lock status, odometer, and software version",
        inputSchema: {
          type: "object",
          properties: {
            vehicle_id: {
              type: "string",
              description: "Tag of the vehicle to get state for"
            }
          },
          required: ["vehicle_id"]
        }
      }
    ]
  };
});

/**
 * Handler for the vehicle control tools.
 */
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  switch (request.params.name) {
    case "wake_up": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) {
        throw new Error("Vehicle ID is required");
      }

      // Validate the vehicle ID exists
      const vehicles = await getVehicles();
      const vehicle = vehicles.find(v =>
        String(v.id) === vehicleId ||
        String(v.vehicle_id) === vehicleId ||
        String(v.vin) === vehicleId
      );

      if (!vehicle) {
        throw new Error(`Vehicle ${vehicleId} not found`);
      }

      try {
        const result = await teslaService.wakeUp(vehicleId);

        return {
          content: [{
            type: "text",
            text: result
              ? `Successfully woke up ${vehicle.display_name || 'your Tesla'} (state: ${result.state})`
              : `Failed to wake up ${vehicle.display_name || 'your Tesla'}`
          }]
        };
      } catch (error) {
        throw new Error(`Failed to wake up vehicle: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    case "refresh_vehicles": {
      await getVehicles(true);

      return {
        content: [{
          type: "text",
          text: `Successfully refreshed the vehicle list. Found ${vehiclesCache.length} vehicles.`
        }]
      };
    }

    case "debug_vehicles": {
      const vehicles = await getVehicles();

      if (vehicles.length === 0) {
        return {
          content: [{
            type: "text",
            text: "No vehicles found. Make sure your Tesla account is properly connected."
          }]
        };
      }

      const debugInfo = vehicles.map(v => {
        return `Vehicle: ${v.display_name || 'Tesla'}\n` +
          `- id: ${v.id}\n` +
          `- vehicle_id: ${v.vehicle_id}\n` +
          `- vin: ${v.vin}\n` +
          `- state: ${v.state}`;
      }).join('\n\n');

      return {
        content: [{
          type: "text",
          text: `Found ${vehicles.length} vehicles:\n\n${debugInfo}`
        }]
      };
    }

    case "get_vehicle_data": {
      const vehicleRef = String(request.params.arguments?.vehicle_id);
      if (!vehicleRef) throw new Error("Vehicle ID is required");
      const vehicle = await resolveVehicle(vehicleRef);
      try {
        const data = await teslaService.getVehicleData(String(vehicle.id));
        return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
      } catch (error) {
        throw new Error(`Failed to get vehicle data: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    case "get_charge_state": {
      const vehicleRef = String(request.params.arguments?.vehicle_id);
      if (!vehicleRef) throw new Error("Vehicle ID is required");
      const vehicle = await resolveVehicle(vehicleRef);
      try {
        const data = await teslaService.getChargeState(String(vehicle.id));
        return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
      } catch (error) {
        throw new Error(`Failed to get charge state: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    case "get_climate_state": {
      const vehicleRef = String(request.params.arguments?.vehicle_id);
      if (!vehicleRef) throw new Error("Vehicle ID is required");
      const vehicle = await resolveVehicle(vehicleRef);
      try {
        const data = await teslaService.getClimateState(String(vehicle.id));
        return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
      } catch (error) {
        throw new Error(`Failed to get climate state: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    case "get_vehicle_state": {
      const vehicleRef = String(request.params.arguments?.vehicle_id);
      if (!vehicleRef) throw new Error("Vehicle ID is required");
      const vehicle = await resolveVehicle(vehicleRef);
      try {
        const data = await teslaService.getVehicleState(String(vehicle.id));
        return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
      } catch (error) {
        throw new Error(`Failed to get vehicle state: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    case "honk_horn": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.honkHorn(vehicleId);
        return { content: [{ type: "text", text: result ? `Successfully honked horn for vehicle ${vehicleId}` : `Failed to honk horn: ${JSON.stringify(result)}` }] };
      } catch (error) { throw new Error(`Failed to honk horn: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "flash_lights": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.flashLights(vehicleId);
        return { content: [{ type: "text", text: result ? `Successfully flashed lights for vehicle ${vehicleId}` : `Failed to flash lights: ${JSON.stringify(result)}` }] };
      } catch (error) { throw new Error(`Failed to flash lights: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "door_lock": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.doorLock(vehicleId);
        return { content: [{ type: "text", text: result ? `Successfully locked doors for vehicle ${vehicleId}` : `Failed to lock doors: ${JSON.stringify(result)}` }] };
      } catch (error) { throw new Error(`Failed to lock doors: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "door_unlock": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.doorUnlock(vehicleId);
        return { content: [{ type: "text", text: result ? `Successfully unlocked doors for vehicle ${vehicleId}` : `Failed to unlock doors: ${JSON.stringify(result)}` }] };
      } catch (error) { throw new Error(`Failed to unlock doors: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "actuate_trunk": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      const whichTrunk = String(request.params.arguments?.which_trunk);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      if (!whichTrunk) throw new Error("which_trunk is required");
      try {
        const result = await teslaService.actuateTrunk(vehicleId, whichTrunk);
        return { content: [{ type: "text", text: result ? `Successfully actuated ${whichTrunk} trunk for vehicle ${vehicleId}` : `Failed to actuate trunk: ${JSON.stringify(result)}` }] };
      } catch (error) { throw new Error(`Failed to actuate trunk: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "set_charge_limit": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      const percent = Number(request.params.arguments?.percent);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      if (!percent || isNaN(percent)) throw new Error("percent is required and must be a number");
      try {
        const result = await teslaService.setChargeLimit(vehicleId, percent);
        return { content: [{ type: "text", text: result ? `Successfully set charge limit to ${percent}% for vehicle ${vehicleId}` : `Failed to set charge limit: ${JSON.stringify(result)}` }] };
      } catch (error) { throw new Error(`Failed to set charge limit: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "set_temps": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      const driverTemp = Number(request.params.arguments?.driver_temp);
      const passengerTemp = Number(request.params.arguments?.passenger_temp);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      if (!driverTemp || isNaN(driverTemp)) throw new Error("driver_temp is required and must be a number");
      if (!passengerTemp || isNaN(passengerTemp)) throw new Error("passenger_temp is required and must be a number");
      try {
        const result = await teslaService.setTemps(vehicleId, driverTemp, passengerTemp);
        return { content: [{ type: "text", text: result ? `Successfully set temperatures (driver: ${driverTemp}, passenger: ${passengerTemp}) for vehicle ${vehicleId}` : `Failed to set temps: ${JSON.stringify(result)}` }] };
      } catch (error) { throw new Error(`Failed to set temps: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "charge_port_door_open": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.chargePortDoorOpen(vehicleId);
        return { content: [{ type: "text", text: result ? `Successfully opened charge port door for vehicle ${vehicleId}` : `Failed to open charge port door: ${JSON.stringify(result)}` }] };
      } catch (error) { throw new Error(`Failed to open charge port door: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "charge_port_door_close": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.chargePortDoorClose(vehicleId);
        return { content: [{ type: "text", text: result ? `Successfully closed charge port door for vehicle ${vehicleId}` : `Failed to close charge port door: ${JSON.stringify(result)}` }] };
      } catch (error) { throw new Error(`Failed to close charge port door: ${error instanceof Error ? error.message : String(error)}`); }
    }

    // ── Climate Commands ────────────────────────────────────────

    case "climate_on": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.climateOn(vehicleId);
        return { content: [{ type: "text", text: `Successfully turned on climate control for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to turn on climate: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "climate_off": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.climateOff(vehicleId);
        return { content: [{ type: "text", text: `Successfully turned off climate control for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to turn off climate: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "seat_heater": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      const position = Number(request.params.arguments?.position);
      const level = Number(request.params.arguments?.level);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      if (isNaN(position)) throw new Error("position is required and must be a number");
      if (isNaN(level)) throw new Error("level is required and must be a number");
      try {
        const result = await teslaService.seatHeater(vehicleId, position, level);
        const seatNames: Record<number, string> = { 0: 'driver', 1: 'passenger', 2: 'rear-left', 4: 'rear-center', 5: 'rear-right' };
        return { content: [{ type: "text", text: `Successfully set ${seatNames[position] || `seat ${position}`} heater to level ${level} for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to set seat heater: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "steering_wheel_heater": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      const state = String(request.params.arguments?.state);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      if (!state) throw new Error("state is required ('on' or 'off')");
      try {
        const result = await teslaService.steeringWheelHeater(vehicleId, state);
        return { content: [{ type: "text", text: `Successfully turned steering wheel heater ${state} for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to set steering wheel heater: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "auto_seat_and_climate": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.autoSeatAndClimate(vehicleId);
        return { content: [{ type: "text", text: `Successfully enabled auto seat and climate for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to enable auto seat and climate: ${error instanceof Error ? error.message : String(error)}`); }
    }

    // ── Charging Commands ───────────────────────────────────────

    case "charge_start": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.chargeStart(vehicleId);
        return { content: [{ type: "text", text: `Successfully started charging for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to start charging: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "charge_stop": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.chargeStop(vehicleId);
        return { content: [{ type: "text", text: `Successfully stopped charging for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to stop charging: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "set_charging_amps": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      const amps = Number(request.params.arguments?.amps);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      if (!amps || isNaN(amps)) throw new Error("amps is required and must be a number");
      try {
        const result = await teslaService.setChargingAmps(vehicleId, amps);
        return { content: [{ type: "text", text: `Successfully set charging amps to ${amps}A for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to set charging amps: ${error instanceof Error ? error.message : String(error)}`); }
    }

    // ── Security Commands ───────────────────────────────────────

    case "set_sentry_mode": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      const state = String(request.params.arguments?.state);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      if (!state) throw new Error("state is required ('on' or 'off')");
      try {
        const result = await teslaService.sentryMode(vehicleId, state);
        return { content: [{ type: "text", text: `Successfully turned sentry mode ${state} for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to set sentry mode: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "valet_mode_on": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.valetModeOn(vehicleId);
        return { content: [{ type: "text", text: `Successfully enabled valet mode for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to enable valet mode: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "valet_mode_off": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.valetModeOff(vehicleId);
        return { content: [{ type: "text", text: `Successfully disabled valet mode for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to disable valet mode: ${error instanceof Error ? error.message : String(error)}`); }
    }

    // ── Windows Commands ────────────────────────────────────────

    case "windows_vent": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.windowsVent(vehicleId);
        return { content: [{ type: "text", text: `Successfully vented windows for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to vent windows: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "windows_close": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.windowsClose(vehicleId);
        return { content: [{ type: "text", text: `Successfully closed windows for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to close windows: ${error instanceof Error ? error.message : String(error)}`); }
    }

    // ── Media Commands ──────────────────────────────────────────

    case "media_toggle_playback": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.mediaTogglePlayback(vehicleId);
        return { content: [{ type: "text", text: `Successfully toggled media playback for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to toggle playback: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "media_next_track": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.mediaNextTrack(vehicleId);
        return { content: [{ type: "text", text: `Successfully skipped to next track for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to skip track: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "media_prev_track": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.mediaPrevTrack(vehicleId);
        return { content: [{ type: "text", text: `Successfully went to previous track for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to go to previous track: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "media_volume_up": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.mediaVolumeUp(vehicleId);
        return { content: [{ type: "text", text: `Successfully increased volume for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to increase volume: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "media_volume_down": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.mediaVolumeDown(vehicleId);
        return { content: [{ type: "text", text: `Successfully decreased volume for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to decrease volume: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "media_set_volume": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      const volume = Number(request.params.arguments?.volume);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      if (isNaN(volume)) throw new Error("volume is required and must be a number");
      try {
        const result = await teslaService.mediaSetVolume(vehicleId, volume);
        return { content: [{ type: "text", text: `Successfully set volume to ${volume} for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to set volume: ${error instanceof Error ? error.message : String(error)}`); }
    }

    // ── Drive Commands ──────────────────────────────────────────

    case "remote_start_drive": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.remoteStartDrive(vehicleId);
        return { content: [{ type: "text", text: `Successfully remote started vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to remote start: ${error instanceof Error ? error.message : String(error)}`); }
    }

    // ── Software Commands ───────────────────────────────────────

    case "schedule_software_update": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      const delaySeconds = Number(request.params.arguments?.delay_seconds);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      if (isNaN(delaySeconds)) throw new Error("delay_seconds is required and must be a number");
      try {
        const result = await teslaService.scheduleSoftwareUpdate(vehicleId, delaySeconds);
        return { content: [{ type: "text", text: `Successfully scheduled software update in ${delaySeconds}s for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to schedule update: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "cancel_software_update": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.cancelSoftwareUpdate(vehicleId);
        return { content: [{ type: "text", text: `Successfully cancelled software update for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to cancel update: ${error instanceof Error ? error.message : String(error)}`); }
    }

    // ── Trunk Commands ──────────────────────────────────────────

    case "trunk_open": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.trunkOpen(vehicleId);
        return { content: [{ type: "text", text: `Successfully opened trunk for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to open trunk: ${error instanceof Error ? error.message : String(error)}`); }
    }

    case "trunk_close": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const result = await teslaService.trunkClose(vehicleId);
        return { content: [{ type: "text", text: `Successfully closed trunk for vehicle ${vehicleId}` }] };
      } catch (error) { throw new Error(`Failed to close trunk: ${error instanceof Error ? error.message : String(error)}`); }
    }

    // ── Data Queries ────────────────────────────────────────────

    case "get_drive_state": {
      const vehicleId = String(request.params.arguments?.vehicle_id);
      if (!vehicleId) throw new Error("Vehicle ID is required");
      try {
        const data = await teslaService.getDriveState(vehicleId);
        return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
      } catch (error) { throw new Error(`Failed to get drive state: ${error instanceof Error ? error.message : String(error)}`); }
    }

    default:
      throw new Error("Unknown tool");
  }
});

/**
 * Handler that lists available prompts.
 * Exposes a prompt to get information about all Tesla vehicles.
 */
server.setRequestHandler(ListPromptsRequestSchema, async () => {
  return {
    prompts: [
      {
        name: "summarize_vehicles",
        description: "Get information about your Tesla vehicles",
      }
    ]
  };
});

/**
 * Handler for the summarize_vehicles prompt.
 * Returns a prompt that includes all vehicle information embedded as resources.
 */
server.setRequestHandler(GetPromptRequestSchema, async (request) => {
  if (request.params.name !== "summarize_vehicles") {
    throw new Error("Unknown prompt");
  }

  const vehicles = await getVehicles();

  if (vehicles.length === 0) {
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "I don't have any Tesla vehicles connected. Please make sure you've set up your Tesla API credentials correctly in the .env file."
          }
        }
      ]
    };
  }

  const embeddedVehicles = vehicles.map(vehicle => ({
    type: "resource" as const,
    resource: {
      uri: `tesla://${vehicle.id}`,
      mimeType: "application/json",
      text: JSON.stringify(vehicle, null, 2)
    }
  }));

  return {
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: "Here is the information about my Tesla vehicles:"
        }
      },
      ...embeddedVehicles.map(vehicle => ({
        role: "user" as const,
        content: vehicle
      })),
      {
        role: "user",
        content: {
          type: "text",
          text: "Please provide a summary of all my Tesla vehicles including their names, battery levels, and current state (online/offline/asleep)."
        }
      }
    ]
  };
});

/**
 * Start the server using stdio transport.
 * This allows the server to communicate via standard input/output streams.
 */
async function main() {
  try {
    // Preload vehicles on startup to catch any auth errors early
    await getVehicles();
    // Don't log this to stdout as it interferes with MCP protocol
    // console.error("Successfully connected to Tesla API");
  } catch (error) {
    // Use stderr instead of stdout for error messages
    console.error("Warning: Failed to connect to Tesla API on startup. Please check your credentials.");
    // Don't include the full error as it might contain sensitive information
    // console.error(error);
    // Continue anyway, since credentials might be updated later
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  // Log to stderr, not stdout
  console.error("Server error:", error);
  process.exit(1);
});
