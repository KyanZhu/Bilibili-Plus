const fs = require('node:fs')
const path = require('node:path')
const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit')
module.exports = async ({ appOutDir, packager }) => {
  const name = packager.appInfo.productFilename
  const file = path.join(appOutDir, name + '.exe')
  const exe = NtExecutable.from(fs.readFileSync(file), { ignoreCert: true })
  const res = NtExecutableResource.from(exe)
  const ico = Data.IconFile.from(fs.readFileSync('resources/icon.ico'))
  const icon = Resource.IconGroupEntry.fromEntries(res.entries)[0]
  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    icon?.id || 1,
    icon?.lang || 1033,
    ico.icons.map((i) => i.data),
  )
  for (const version of Resource.VersionInfo.fromEntries(res.entries)) {
    for (const lang of version.getAvailableLanguages()) {
      version.setStringValues(lang, {
        ProductName: name,
        FileDescription: name,
        CompanyName: name,
        InternalName: name,
        OriginalFilename: name + '.exe',
      })
      version.setFileVersion(packager.appInfo.version, lang.lang)
      version.setProductVersion(packager.appInfo.version, lang.lang)
    }
    version.outputToResourceEntries(res.entries)
  }
  res.outputResource(exe)
  fs.writeFileSync(file, Buffer.from(exe.generate()))
}
