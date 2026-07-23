// settings.js — Settings window renderer logic
// Runs in a context-isolated renderer (no Node). All IPC goes through the
// `window.outfitAPI` bridge exposed by preload.js.

const hotkeyInput = document.getElementById('hotkey');
const sidebarWidthInput = document.getElementById('sidebarWidth');
const sidebarHeightInput = document.getElementById('sidebarHeight');
const sensitivityInput = document.getElementById('sensitivity');
const captureModeInput = document.getElementById('captureMode');
const backendInput = document.getElementById('detectionBackend');
const anthropicKeyInput = document.getElementById('anthropicKey');
const modelInput = document.getElementById('detectionModel');
const localModelInput = document.getElementById('localModel');
const localHierarchicalInput = document.getElementById('localHierarchical');
const amazonRegionInput = document.getElementById('amazonRegion');
const serpApiKeyInput = document.getElementById('serpApiKey');
const productProviderInput = document.getElementById('productProvider');
const watchIntervalInput = document.getElementById('watchModeInterval');
const watchMaxInput = document.getElementById('watchModeMaxDuration');
const saveBtn = document.getElementById('saveBtn');
const resetBtn = document.getElementById('resetBtn');
const successMessage = document.getElementById('successMessage');

let currentSettings = {};

// Load settings on page load
async function loadSettings() {
  try {
    currentSettings = await window.outfitAPI.getSettings();
    console.log('Loaded settings:', currentSettings);

    hotkeyInput.value = currentSettings.hotkey || 'CommandOrControl+Alt+O';
    sidebarWidthInput.value = currentSettings.sidebarWidth || 400;
    sidebarHeightInput.value = currentSettings.sidebarHeight || 600;
    sensitivityInput.value = currentSettings.detectionSensitivity ?? 0.5;
    captureModeInput.value = currentSettings.captureMode || 'fullscreen';
    backendInput.value = currentSettings.detectionBackend || 'auto';
    anthropicKeyInput.value = currentSettings.anthropicApiKey || '';
    modelInput.value = currentSettings.detectionModel || 'claude-haiku-4-5';
    localModelInput.value = currentSettings.localModel || '';
    localHierarchicalInput.checked = currentSettings.localHierarchical !== false;
    amazonRegionInput.value = currentSettings.amazonRegion || 'auto';
    serpApiKeyInput.value = currentSettings.serpApiKey || '';
    productProviderInput.value = currentSettings.productProvider || 'shopping';
    watchIntervalInput.value = currentSettings.watchModeInterval || 15;
    // Stored as seconds, shown as minutes.
    watchMaxInput.value = Math.round((currentSettings.watchModeMaxDuration || 7200) / 60);

    // Update the "Auto-detect" label + hint with the timezone-detected region.
    try {
      const region = await window.outfitAPI.getRegionInfo();
      const autoOption = amazonRegionInput.querySelector('option[value="auto"]');
      if (autoOption && region) {
        const cc = region.detectedCountry ? ` · ${region.detectedCountry}` : '';
        autoOption.textContent = `Auto-detect — amazon.${region.autoTld}${cc}`;
        const hint = document.getElementById('amazonRegionHint');
        if (hint && region.detectedTimezone) {
          const dest = region.detectedCountry || 'default (amazon.com)';
          hint.textContent = `Auto-detect from your system timezone: ${region.detectedTimezone} → ${dest}. `
            + 'Also sets the country for real (SerpApi) products. Google Shopping & eBay links are global.';
        }
      }
    } catch (_e) { /* leave default label */ }
  } catch (err) {
    console.error('Error loading settings:', err);
  }
}

// Save settings
async function saveSettings() {
  const updatedSettings = {
    hotkey: hotkeyInput.value,
    sidebarWidth: parseInt(sidebarWidthInput.value, 10),
    sidebarHeight: parseInt(sidebarHeightInput.value, 10),
    detectionSensitivity: parseFloat(sensitivityInput.value),
    detectionBackend: backendInput.value,
    anthropicApiKey: anthropicKeyInput.value.trim(),
    detectionModel: modelInput.value,
    localModel: localModelInput.value.trim(),
    localHierarchical: localHierarchicalInput.checked,
    amazonRegion: amazonRegionInput.value,
    serpApiKey: serpApiKeyInput.value.trim(),
    productProvider: productProviderInput.value,
    captureMode: captureModeInput.value,
    watchModeInterval: parseInt(watchIntervalInput.value, 10),
    watchModeMaxDuration: parseInt(watchMaxInput.value, 10) * 60,
  };

  try {
    const saved = await window.outfitAPI.setSettings(updatedSettings);
    console.log('Settings saved:', saved);

    successMessage.textContent = 'Settings saved successfully!';
    successMessage.style.display = 'block';
    setTimeout(() => {
      successMessage.style.display = 'none';
    }, 3000);
  } catch (err) {
    console.error('Error saving settings:', err);
    alert('Failed to save settings: ' + err.message);
  }
}

// Reset to defaults
async function resetSettings() {
  if (!confirm('Are you sure you want to reset all settings to defaults?')) {
    return;
  }

  try {
    const defaults = await window.outfitAPI.resetSettings();
    console.log('Settings reset to defaults:', defaults);
    await loadSettings();

    successMessage.textContent = 'Settings reset to defaults!';
    successMessage.style.display = 'block';
    setTimeout(() => {
      successMessage.style.display = 'none';
    }, 3000);
  } catch (err) {
    console.error('Error resetting settings:', err);
    alert('Failed to reset settings: ' + err.message);
  }
}

saveBtn.addEventListener('click', saveSettings);
resetBtn.addEventListener('click', resetSettings);

// Listen for config updates from main process
window.outfitAPI.onConfigUpdated((settings) => {
  console.log('Settings updated from main process:', settings);
  currentSettings = settings;
});

document.addEventListener('DOMContentLoaded', loadSettings);
