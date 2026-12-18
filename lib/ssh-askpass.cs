using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;

internal static class SshAskpass
{
    private static readonly byte[] Entropy = Encoding.ASCII.GetBytes("AnimStudio SSH Password");

    public static int Main(string[] args)
    {
        byte[] password = null;
        try
        {
            if (args.Length == 1 && args[0] == "--protect")
            {
                using (var input = new MemoryStream())
                {
                    Console.OpenStandardInput().CopyTo(input);
                    password = input.ToArray();
                }
                var protectedPassword = ProtectedData.Protect(password, Entropy, DataProtectionScope.CurrentUser);
                Console.WriteLine(Convert.ToBase64String(protectedPassword));
            }
            else
            {
                var protectedPassword = Convert.FromBase64String(Environment.GetEnvironmentVariable("ANIMSTUDIO_SSH_SECRET"));
                // Existing password boxes retain their original public DPAPI label.
                var label = Environment.GetEnvironmentVariable("ANIMSTUDIO_SSH_ENTROPY");
                var entropy = String.IsNullOrEmpty(label) ? Entropy : Encoding.ASCII.GetBytes(label);
                password = ProtectedData.Unprotect(protectedPassword, entropy, DataProtectionScope.CurrentUser);
                var output = Console.OpenStandardOutput();
                output.Write(password, 0, password.Length);
                output.WriteByte(10);
                output.Flush();
            }
            return 0;
        }
        catch
        {
            Console.Error.WriteLine("AnimStudio SSH password could not be accessed for this Windows user.");
            return 1;
        }
        finally
        {
            if (password != null) Array.Clear(password, 0, password.Length);
        }
    }
}
