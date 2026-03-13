import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';

const execFileAsync = promisify(execFile);
const tokenStr = process.env.TESLA_ACCESS_TOKEN || "fake_token";
const binaryPath = path.join(process.cwd(), 'bin', 'tesla-control');

async function testTokenFormat(format: string, ext: string, content: string) {
    const filePath = path.join(process.cwd(), `test_token_${format}${ext}`);
    fs.writeFileSync(filePath, content);
    console.log(`\nTesting format: ${format}`);
    try {
        const args = ['-ble=false', '-vin', 'fake_vin', '-token-file', filePath, 'honk-horn'];
        const { stdout, stderr } = await execFileAsync(binaryPath, args, { env: { ...process.env, TESLA_KEY_FILE: path.join(process.cwd(), 'keys', 'private-key.pem') } });
        console.log(`STDOUT:`, stdout);
        console.log(`STDERR:`, stderr);
    } catch (e: any) {
        console.log(`EXECPTION (expected if fake data):`, e.message);
        console.log(`STDERR:`, e.stderr);
        // We are looking for "failed to parse token" or similar
    }
    fs.unlinkSync(filePath);
}

async function run() {
    await testTokenFormat('raw', '.txt', tokenStr);
    await testTokenFormat('json_flat', '.json', JSON.stringify({ access_token: tokenStr }));
    console.log("Done");
}

run();
