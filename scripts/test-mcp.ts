import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { TeslaService } from "../src/teslaService.js";

async function main() {
  console.log("▶️ Initializing TeslaService to fetch vehicle_id...");
  const teslaService = new TeslaService();
  
  // Wait for the token to refresh if necessary by calling a simple endpoint
  const vehicles = await teslaService.getVehicles();
  if (vehicles.length === 0) {
    console.error("No vehicles found or authentication failed.");
    return;
  }
  const vehicleId = vehicles[0].id;
  console.log(`✅ Using vehicle_id: ${vehicleId}`);

  const transport = new StdioClientTransport({
    command: "node",
    args: ["./build/index.js"]
  });

  const client = new Client(
    {
      name: "test-commands-client",
      version: "1.0.0",
    },
    {
      capabilities: {},
    }
  );

  await client.connect(transport);
  console.log("Connected to MCP server.");

  try {
    console.log("▶️ Calling tool 'wake_up'...");
    const wakeResult = await client.callTool({
      name: "wake_up",
      arguments: { vehicle_id: vehicleId }
    });
    console.log("wake_up result:");
    console.dir(wakeResult, { depth: null });

    console.log("▶️ Waiting 3 seconds for vehicle to fully wake...");
    await new Promise(r => setTimeout(r, 3000));

    // Try a benign command
    console.log("▶️ Calling tool 'flash_lights'...");
    const flashResult = await client.callTool({
      name: "flash_lights",
      arguments: { vehicle_id: vehicleId }
    });
    console.log("flash_lights result:");
    console.dir(flashResult, { depth: null });

  } catch (err) {
    console.error("Error calling tools:", err);
  } finally {
    await transport.close();
  }
}

main().catch(console.error);
