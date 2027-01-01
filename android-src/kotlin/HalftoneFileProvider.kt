package com.saurav.halftone

import androidx.core.content.FileProvider

/**
 * Dedicated FileProvider subclass for in-app APK updates so it never conflicts
 * with Tauri's default FileProvider authority or file_paths.xml.
 */
class HalftoneFileProvider : FileProvider()
