package expo.modules.savedocument

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.Serializable

// The system "Save as" dialog (ACTION_CREATE_DOCUMENT). Unlike the folder picker
// (ACTION_OPEN_DOCUMENT_TREE), which Android 11+ blocks for Download and the storage root
// ("Can't use this folder"), it can save anywhere and lets the user change the file name.
class SaveDocumentModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("SaveDocument")

    lateinit var launcher: AppContextActivityResultLauncher<CreateDocumentInput, Uri?>

    RegisterActivityContracts {
      launcher = registerForActivityResult(CreateDocumentContract())
    }

    // Resolves { uri, name } of the created (empty) file, or null when the user cancels.
    AsyncFunction("createDocumentAsync") Coroutine { fileName: String ->
      val uri = launcher.launch(CreateDocumentInput(fileName))
      if (uri == null) {
        null
      } else {
        keepAccess(uri)
        mapOf("uri" to uri.toString(), "name" to (displayName(uri) ?: fileName))
      }
    }
  }

  // Keeps read/write access after an app restart. Not every provider offers it; saving in this
  // session works either way.
  private fun keepAccess(uri: Uri) {
    try {
      context.contentResolver.takePersistableUriPermission(
        uri,
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      )
    } catch (_: SecurityException) {
    }
  }

  // The name the file actually got: the user may have renamed it, and providers add " (1)" when
  // the name is taken.
  private fun displayName(uri: Uri): String? =
    try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) cursor.getString(0) else null
      }
    } catch (_: Exception) {
      null
    }
}

internal data class CreateDocumentInput(val fileName: String) : Serializable

internal class CreateDocumentContract : AppContextActivityResultContract<CreateDocumentInput, Uri?> {
  override fun createIntent(context: Context, input: CreateDocumentInput): Intent =
    Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      // With any concrete type, providers enforce a matching extension: "script.py" as text/plain
      // becomes "script.py.txt". application/octet-stream keeps the name exactly as typed.
      type = "application/octet-stream"
      putExtra(Intent.EXTRA_TITLE, input.fileName)
    }

  override fun parseResult(input: CreateDocumentInput, resultCode: Int, intent: Intent?): Uri? =
    if (resultCode == Activity.RESULT_OK) intent?.data else null
}
