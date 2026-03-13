import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

async function run() {
  const transport = new StdioClientTransport({
    command: "node",
    args: ["build/index.js"]
  });

  const client = new Client(
    { name: "test-client", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );

  await client.connect(transport);

  console.log("Connected. Getting vehicles via ListResources...");
  const resources = await client.listResources();
  console.log("Resources:", JSON.stringify(resources, null, 2));

  if (resources.resources.length === 0) {
    console.log("No vehicles found.");
    process.exit(0);
  }

  // Get the first vehicle's ID from the URI
  const vehicleUri = resources.resources[0].uri;
  const vehicleId = vehicleUri.replace('tesla://', '');
  
  console.log(`\nTesting tools for vehicle ${vehicleId}`);

  console.log("\nCalling wake_up:");
  try {
    const wakeResult = await client.callTool({
      name: "wake_up",
      arguments: { vehicle_id: vehicleId }
    });
    console.log(JSON.stringify(wakeResult, null, 2));
    
    // Wait a few seconds for the vehicle to wake up
    console.log("\nWaiting 10 seconds for vehicle to wake...");
    await new Promise(resolve => setTimeout(resolve, 10000));
  } catch (err) {
    console.log("Error waking up vehicle:", err);
  }

  console.log("\nCalling get_vehicle_data:");
  try {
    const result = await client.callTool({
      name: "get_vehicle_data",
      arguments: { vehicle_id: vehicleId }
    });
    const parsedContent = JSON.parse(result.content[0].text);
    console.log("Successfully retrieved data! Keys:", Object.keys(parsedContent));
    console.log("Drive State:", JSON.stringify(parsedContent.drive_state, null, 2));
  } catch (err) {
    console.log("Error calling get_vehicle_data:", err);
  }

  console.log("\nTesting complete. Closing.");
  process.exit(0);
}

run().catch(console.error);
