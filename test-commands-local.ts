import teslaService from './src/teslaService.js';

async function run() {
    try {
        console.log("Fetching vehicles...");
        const vehicles = await teslaService.getVehicles();
        if (vehicles.length === 0) {
            console.log("No vehicles found.");
            return;
        }
        const vehicleId = vehicles[0].id;
        console.log(`Using vehicle ID: ${vehicleId}`);

        console.log("Waking up vehicle...");
        await teslaService.wakeUp(vehicleId);

        console.log("Testing getVehicleData...");
        try {
            const data = await teslaService.getVehicleData(vehicleId);
            console.log("Data:", data ? "Success" : "Empty");
        } catch (e) {
            console.error("getVehicleData failed:", e.message);
        }

        console.log("Testing honkHorn...");
        try {
            const res = await teslaService.honkHorn(vehicleId);
            console.log("honkHorn:", res);
        } catch (e) {
            console.error("honkHorn failed:", e.message);
        }
    } catch (error) {
        console.error("Test failed:", error);
    }
}

run();
