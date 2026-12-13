// Helper invoked under a chosen node binary: runs the CLI's native-sqlite
// diagnostic against an arbitrary install root (argv[2]). Exit 0 when the
// module loads, 3 when it throws — the error code line is printed to stdout.
import {checkNativeSqlite} from '../../bin/flymind.mjs'
try{
 checkNativeSqlite(process.argv[2])
 console.log('NATIVE_OK')
}catch(error){
 console.log((error instanceof Error?error.message:String(error)).split(':')[0])
 process.exitCode=3
}
