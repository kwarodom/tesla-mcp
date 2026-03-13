/**
 * Tesla Fleet API service
 * A service for connecting to and interacting with the Tesla Fleet API
 * Based on documentation at: https://developer.tesla.com/docs/fleet-api
 */

import axios from 'axios';
import dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

// For ESM __dirname equivalent
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load environment variables from different potential locations
const envPaths = [
    path.join(process.cwd(), '.env'),
    path.join(__dirname, '../.env'),
    path.join(__dirname, '../../.env'),
];

let envLoaded = false;
for (const envPath of envPaths) {
    if (fs.existsSync(envPath)) {
        console.error(`Loading environment from ${envPath}`);
        dotenv.config({ path: envPath });
        envLoaded = true;
        break;
    }
}

if (!envLoaded) {
    console.error('Warning: No .env file found. Environment variables must be set manually.');
}

// Print environment variable status for debugging (to stderr so it doesn't interfere with MCP)
console.error(`Environment check: TESLA_CLIENT_ID=${process.env.TESLA_CLIENT_ID ? 'set' : 'not set'}, TESLA_CLIENT_SECRET=${process.env.TESLA_CLIENT_SECRET ? 'set' : 'not set'}, TESLA_REFRESH_TOKEN=${process.env.TESLA_REFRESH_TOKEN ? 'set' : 'not set'}`);

// Paths to keys
const PROJECT_ROOT = path.join(__dirname, '..');
const KEYS_DIR = path.join(PROJECT_ROOT, 'keys');
const PRIVATE_KEY_PATH = path.join(KEYS_DIR, 'private-key.pem');

// API constants - choose the appropriate endpoint based on your region
const BASE_URLS = {
    'NA': 'https://fleet-api.prd.na.vn.cloud.tesla.com', // North America, Asia-Pacific (excluding China)
    'EU': 'https://fleet-api.prd.eu.vn.cloud.tesla.com', // Europe, Middle East, Africa
    'CN': 'https://fleet-api.prd.cn.vn.cloud.tesla.cn'   // China
};
const BASE_URL = BASE_URLS.NA; // Default to North America
const AUTH_URL = 'https://auth.tesla.com/oauth2/v3/token';

// Types
export interface Vehicle {
    id: string;
    vin: string;
    display_name: string;
    state: string;
    vehicle_id: number;
    [key: string]: any;
}

export interface VehicleData {
    id: string;
    vehicle_id: number;
    vin: string;
    charge_state?: {
        battery_level: number;
        usable_battery_level: number;
        charging_state: string;
        time_to_full_charge: number;
        charge_limit_soc: number;
    };
    climate_state?: {
        inside_temp: number;
        outside_temp: number;
        is_climate_on: boolean;
    };
    vehicle_state?: {
        locked: boolean;
        odometer: number;
        software_update: {
            status: string;
            version: string;
        };
    };
    [key: string]: any;
}

// Check registration status
function isAppRegistered(): boolean {
    return fs.existsSync(PRIVATE_KEY_PATH);
}

// Tesla API Service class
export class TeslaService {
    private accessToken: string | null = null;
    private tokenExpiration: number = 0;
    private isRegistered: boolean = false;

    constructor() {
        this.isRegistered = isAppRegistered();
        if (!this.isRegistered) {
            // We'll use a specific error instead of console.warn
            console.error('Warning: Application does not appear to be registered with Tesla API');
            console.error('Run "pnpm register" to complete the registration process');
        }
    }

    /**
     * Authorize with the Tesla API using the refresh token
     * Following the official OAuth flow from Tesla's documentation
     */
    private async authorize(): Promise<void> {
        try {
            // Get credentials from environment
            const clientId = process.env.TESLA_CLIENT_ID;
            const clientSecret = process.env.TESLA_CLIENT_SECRET;
            const refreshToken = process.env.TESLA_REFRESH_TOKEN;

            // Validate credentials
            if (!clientId) {
                throw new Error('TESLA_CLIENT_ID is not set in environment variables');
            }
            if (!clientSecret) {
                throw new Error('TESLA_CLIENT_SECRET is not set in environment variables');
            }
            if (!refreshToken) {
                throw new Error('TESLA_REFRESH_TOKEN is not set in environment variables');
            }

            // Create form data
            const params = new URLSearchParams();
            params.append('grant_type', 'refresh_token');
            params.append('client_id', clientId);
            params.append('client_secret', clientSecret);
            params.append('refresh_token', refreshToken);
            params.append('scope', 'openid offline_access vehicle_device_data vehicle_cmds vehicle_charging_cmds');

            const response = await axios.post(AUTH_URL, params, {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            });

            this.accessToken = response.data.access_token;
            // Set token expiration (token is valid for response.data.expires_in seconds)
            this.tokenExpiration = Date.now() + (response.data.expires_in * 1000);
        } catch (error: any) {
            // Simplify error logging to avoid interfering with JSON
            const errorDetails = error.response?.data || error.message;
            throw new Error(`Failed to authorize with Tesla API: ${JSON.stringify(errorDetails)}`);
        }
    }

    /**
     * Get access token, refreshing if necessary
     */
    private async getAccessToken(): Promise<string> {
        console.error(`[DEBUG] Getting access token. Current status: ${this.accessToken ? 'token exists' : 'no token'}, expired: ${Date.now() >= this.tokenExpiration}`);

        // If token is not set or is expired, refresh it
        if (!this.accessToken || Date.now() >= this.tokenExpiration) {
            console.error(`[DEBUG] Token needs refresh, calling authorize()`);
            await this.authorize();
        }

        if (!this.accessToken) {
            console.error(`[DEBUG] Critical error: Still no access token after authorize()`);
            throw new Error('Could not obtain access token');
        }

        console.error(`[DEBUG] Returning access token (first 5 chars: ${this.accessToken.substring(0, 5)}...)`);
        return this.accessToken;
    }

    /**
     * Get list of vehicles
     */
    async getVehicles(): Promise<Vehicle[]> {
        const token = await this.getAccessToken();

        try {
            if (!this.isRegistered) {
                throw new Error('Application is not registered with Tesla API. Run "pnpm register" to complete the registration process');
            }

            const response = await axios.get(`${BASE_URL}/api/1/vehicles`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
            });

            return response.data.response || [];
        } catch (error: any) {
            // Simplify error handling
            throw new Error('Failed to fetch vehicles');
        }
    }

    /**
     * Wake up a vehicle
     * This is often needed before sending commands to a vehicle that is asleep
     */
    async wakeUp(vehicleId: string): Promise<Vehicle> {
        console.error(`[DEBUG] Starting wakeUp for vehicle ${vehicleId}`);
        const token = await this.getAccessToken();
        console.error(`[DEBUG] Got access token for wakeUp (length: ${token.length})`);

        try {
            if (!this.isRegistered) {
                console.error(`[DEBUG] Error: Application is not registered with Tesla API`);
                throw new Error('Application is not registered with Tesla API. Run "pnpm register" to complete the registration process');
            }

            const wakeUpUrl = `${BASE_URL}/api/1/vehicles/${vehicleId}/wake_up`;
            console.error(`[DEBUG] Sending wake_up request to URL: ${wakeUpUrl}`);

            try {
                const response = await axios.post(wakeUpUrl, {}, {
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json',
                    },
                });

                console.error(`[DEBUG] Wake up response status: ${response.status}`);
                if (response.data && response.data.response) {
                    console.error(`[DEBUG] Vehicle state after wake_up: ${response.data.response.state}`);
                } else {
                    console.error(`[DEBUG] Unexpected response format: ${JSON.stringify(response.data)}`);
                }

                return response.data.response;
            } catch (axiosError: any) {
                console.error(`[DEBUG] Axios error in wake_up request: ${axiosError.message}`);
                if (axiosError.response) {
                    console.error(`[DEBUG] Response status: ${axiosError.response.status}`);
                    console.error(`[DEBUG] Response data: ${JSON.stringify(axiosError.response.data, null, 2)}`);
                }
                throw axiosError;
            }
        } catch (error: any) {
            console.error(`[DEBUG] Error in wakeUp: ${error.message}`);
            throw new Error(`Failed to wake up vehicle: ${error.message}`);
        }
    }
    /**
     * Get all vehicle data
     * Tesla Fleet API requires explicit endpoint categories
     */
    async getVehicleData(vehicleId: string, endpoints: string = ''): Promise<any> {
        const token = await this.getAccessToken();

        try {
            if (!this.isRegistered) {
                throw new Error('Application is not registered with Tesla API. Run "pnpm register" to complete the registration process');
            }
            // When no specific endpoint is requested, query all known categories
            // Note: location_data requires vehicle_location OAuth scope which may not be granted
            const allEndpoints = 'charge_state;climate_state;drive_state;vehicle_state;vehicle_config';
            const queryEndpoints = endpoints || allEndpoints;
            const url = `${BASE_URL}/api/1/vehicles/${vehicleId}/vehicle_data?endpoints=${encodeURIComponent(queryEndpoints)}`;
            console.error(`[DEBUG] Fetching vehicle data from: ${url}`);
            const response = await axios.get(url, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
            });

            return response.data.response;
        } catch (error: any) {
            const errDetail = error.response?.data ? JSON.stringify(error.response.data) : error.message;
            throw new Error(`Failed to fetch vehicle data: ${errDetail}`);
        }
    }

    /**
     * Get charge state (battery level, charging status, etc.)
     */
    async getChargeState(vehicleId: string): Promise<any> {
        try {
            const data = await this.getVehicleData(vehicleId, "charge_state");
            return data.charge_state;
        } catch (error: any) {
            throw new Error(`Failed to fetch charge state: ${error.message}`);
        }
    }

    /**
     * Get climate state (temperature, etc.)
     */
    async getClimateState(vehicleId: string): Promise<any> {
        try {
            const data = await this.getVehicleData(vehicleId, "climate_state");
            return data.climate_state;
        } catch (error: any) {
            throw new Error(`Failed to fetch climate state: ${error.message}`);
        }
    }

    /**
     * Get vehicle state (doors locked, odometer, etc.)
     */
    async getVehicleState(vehicleId: string): Promise<any> {
        try {
            const data = await this.getVehicleData(vehicleId, "vehicle_state");
            return data.vehicle_state;
        } catch (error: any) {
            throw new Error(`Failed to fetch vehicle state: ${error.message}`);
        }
    }

    /**
     * Get VIN from vehicle ID
     */
    private async getVinFromVehicleId(vehicleId: string): Promise<string> {
        const vehicles = await this.getVehicles();
        // Exact match on id, id_s, vehicle_id, or vin
        const vehicle = vehicles.find((v: any) =>
            v.id_s === vehicleId ||
            v.vehicle_id?.toString() === vehicleId ||
            v.id?.toString() === vehicleId ||
            v.vin === vehicleId ||
            (v.display_name && v.display_name.toLowerCase() === vehicleId.toLowerCase())
        );
        if (vehicle) return vehicle.vin;

        // Fallback: treat as 1-based index
        const idx = parseInt(vehicleId, 10);
        if (!isNaN(idx) && idx >= 1 && idx <= vehicles.length) {
            return vehicles[idx - 1].vin;
        }

        const available = vehicles.map((v: any, i: number) => `  ${i + 1}. id=${v.id}, vin=${v.vin}, name=${v.display_name}`).join('\n');
        throw new Error(`Could not find vehicle "${vehicleId}". Available:\n${available}`);
    }

    /**
     * Execute a command using the official tesla-control Go binary for E2EE signing
     */
    private async executeSignedCommand(vehicleId: string, commandArgs: string[]): Promise<any> {
        const token = await this.getAccessToken();
        let vin = vehicleId;
        
        // If vehicleId doesn't look like a VIN (17 chars), try to look it up
        if (vehicleId.length !== 17) {
            try {
                vin = await this.getVinFromVehicleId(vehicleId);
            } catch (e) {
                console.error(`[DEBUG] Failed to lookup VIN for ${vehicleId}, trying to use it as VIN anyway.`);
            }
        }
        
        const binaryPath = path.join(PROJECT_ROOT, 'bin', 'tesla-control');
        if (!fs.existsSync(binaryPath)) {
            throw new Error('tesla-control binary not found. Please run scripts/install-vehicle-command.sh first.');
        }
        
        const tokenFile = path.join(os.tmpdir(), `tesla_token_${vin}_${Date.now()}.txt`);
        fs.writeFileSync(tokenFile, token, { mode: 0o600 });
        
        const args = [
            '-ble=false',
            '-debug',
            '-vin', vin,
            '-token-file', tokenFile,
            '-key-file', PRIVATE_KEY_PATH,
            '-command-timeout', '10s',
            ...commandArgs
        ];
        
        try {
            console.error(`[DEBUG] Executing: tesla-control -ble=false -debug -vin ${vin} -key-file ... ${commandArgs.join(' ')}`);
            const { stdout, stderr } = await execFileAsync(binaryPath, args, { timeout: 30000 });
            
            if (stdout) console.error(`[DEBUG] tesla-control stdout: ${stdout}`);
            if (stderr) console.error(`[DEBUG] tesla-control stderr: ${stderr}`);
            
            return { result: true, message: stdout.trim() || 'Command successfully executed' };
        } catch (error: any) {
            const errMsg = error.message + (error.stderr || '');
            if (errMsg.includes('not been paired') || errMsg.includes('key has not been')) {
                throw new Error(
                    `Vehicle rejected command: your public key has not been paired with the vehicle.\n` +
                    `To pair your key, you need physical access to the vehicle:\n` +
                    `  1. Run: tesla-control -ble add-key keys/public-key.pem owner cloud_key\n` +
                    `  2. Tap your NFC key card on the center console when prompted\n` +
                    `  3. The key will be enrolled and commands will work`
                );
            }
            throw new Error(`Failed to execute signed command: ${error.message} \n ${error.stderr || ''}`);
        } finally {
            try {
                if (fs.existsSync(tokenFile)) {
                    fs.unlinkSync(tokenFile);
                }
            } catch (e) {
                // Ignore cleanup error
            }
        }
    }

    /**
     * Send a command to a vehicle via HTTP REST API (Legacy, fails on newer vehicles without E2EE)
     */
    private async sendCommand(vehicleId: string, command: string, data: any = {}): Promise<any> {
        const token = await this.getAccessToken();

        try {
            if (!this.isRegistered) {
                throw new Error('Application is not registered with Tesla API. Run "pnpm register" to complete the registration process');
            }

            const response = await axios.post(`${BASE_URL}/api/1/vehicles/${vehicleId}/command/${command}`, data, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                timeout: 30000 // Allow up to 30 seconds for command to complete
            });

            if (response.data && response.data.response) {
                return response.data.response;
            }
            return response.data;
        } catch (error: any) {
            throw new Error(`Failed to execute command ${command}: ${error.response?.data?.error || error.message}`);
        }
    }

    /**
     * Honk the horn
     */
    async honkHorn(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['honk']);
    }

    /**
     * Flash the headlights
     */
    async flashLights(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['flash-lights']);
    }

    /**
     * Lock the doors
     */
    async doorLock(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['lock']);
    }

    /**
     * Unlock the doors
     */
    async doorUnlock(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['unlock']);
    }

    /**
     * Actuate the trunk (open or close)
     * @param whichTrunk 'front' or 'rear'
     */
    async actuateTrunk(vehicleId: string, whichTrunk: string): Promise<any> {
        if (whichTrunk.toLowerCase() === 'front') {
           return this.executeSignedCommand(vehicleId, ['frunk-open']);
        }
        return this.executeSignedCommand(vehicleId, ['trunk-move']);
    }

    /**
     * Set the charge limit
     * @param percent Charge limit percentage (e.g., 80)
     */
    async setChargeLimit(vehicleId: string, percent: number): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['charging-set-limit', percent.toString()]);
    }

    /**
     * Set the climate temperatures
     * @param driverTemp Temperature in Celsius
     * @param passengerTemp Temperature in Celsius
     */
    async setTemps(vehicleId: string, driverTemp: number, passengerTemp: number): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['climate-set-temp', driverTemp.toString(), passengerTemp.toString()]);
    }

    /**
     * Open the charge port door
     */
    async chargePortDoorOpen(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['charge-port-open']);
    }

    /**
     * Close the charge port door
     */
    async chargePortDoorClose(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['charge-port-close']);
    }

    // ── Climate Commands ──────────────────────────────────────────────

    /**
     * Turn on climate control (preconditioning)
     */
    async climateOn(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['climate-on']);
    }

    /**
     * Turn off climate control
     */
    async climateOff(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['climate-off']);
    }

    /**
     * Set seat heater level
     * @param position Seat position (e.g. 0=driver, 1=passenger, 2=rear-left, 4=rear-center, 5=rear-right)
     * @param level Heat level 0-3 (0=off, 3=max)
     */
    async seatHeater(vehicleId: string, position: number, level: number): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['seat-heater', position.toString(), level.toString()]);
    }

    /**
     * Set steering wheel heater on or off
     */
    async steeringWheelHeater(vehicleId: string, state: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['steering-wheel-heater', state]);
    }

    /**
     * Turn on automatic seat heating and HVAC
     */
    async autoSeatAndClimate(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['auto-seat-and-climate']);
    }

    // ── Charging Commands ─────────────────────────────────────────────

    /**
     * Start charging
     */
    async chargeStart(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['charging-start']);
    }

    /**
     * Stop charging
     */
    async chargeStop(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['charging-stop']);
    }

    /**
     * Set charging amps
     */
    async setChargingAmps(vehicleId: string, amps: number): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['charging-set-amps', amps.toString()]);
    }

    // ── Security Commands ─────────────────────────────────────────────

    /**
     * Set sentry mode on or off
     */
    async sentryMode(vehicleId: string, state: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['sentry-mode', state]);
    }

    /**
     * Enable valet mode
     */
    async valetModeOn(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['valet-mode-on']);
    }

    /**
     * Disable valet mode
     */
    async valetModeOff(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['valet-mode-off']);
    }

    // ── Windows Commands ──────────────────────────────────────────────

    /**
     * Vent all windows
     */
    async windowsVent(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['windows-vent']);
    }

    /**
     * Close all windows
     */
    async windowsClose(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['windows-close']);
    }

    // ── Media Commands ────────────────────────────────────────────────

    /**
     * Toggle media play/pause
     */
    async mediaTogglePlayback(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['media-toggle-playback']);
    }

    /**
     * Next track
     */
    async mediaNextTrack(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['media-next-track']);
    }

    /**
     * Previous track
     */
    async mediaPrevTrack(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['media-previous-track']);
    }

    /**
     * Volume up
     */
    async mediaVolumeUp(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['media-volume-up']);
    }

    /**
     * Volume down
     */
    async mediaVolumeDown(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['media-volume-down']);
    }

    /**
     * Set volume to specific level (0.0 to 11.0)
     */
    async mediaSetVolume(vehicleId: string, volume: number): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['media-set-volume', volume.toString()]);
    }

    // ── Drive Commands ────────────────────────────────────────────────

    /**
     * Remote start the vehicle (keyless driving must be enabled)
     */
    async remoteStartDrive(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['drive']);
    }

    // ── Software Commands ─────────────────────────────────────────────

    /**
     * Schedule a software update
     * @param delaySeconds Seconds to wait before starting the update
     */
    async scheduleSoftwareUpdate(vehicleId: string, delaySeconds: number): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['software-update-start', delaySeconds.toString()]);
    }

    /**
     * Cancel a pending software update
     */
    async cancelSoftwareUpdate(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['software-update-cancel']);
    }

    // ── Trunk Commands (explicit open/close) ──────────────────────────

    /**
     * Open the rear trunk
     */
    async trunkOpen(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['trunk-open']);
    }

    /**
     * Close the rear trunk (only works on certain vehicle types)
     */
    async trunkClose(vehicleId: string): Promise<any> {
        return this.executeSignedCommand(vehicleId, ['trunk-close']);
    }

    // ── Data Queries ──────────────────────────────────────────────────

    /**
     * Get drive state (location, speed, heading)
     */
    async getDriveState(vehicleId: string): Promise<any> {
        try {
            const data = await this.getVehicleData(vehicleId, "drive_state");
            return data.drive_state;
        } catch (error: any) {
            throw new Error(`Failed to fetch drive state: ${error.message}`);
        }
    }
}

// Create and export default instance
const teslaService = new TeslaService();
export default teslaService; 