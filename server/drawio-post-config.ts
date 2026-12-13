/**
 * FlyMind integration patch appended when the fixed public draw.io PostConfig
 * asset is served. The ignored vendor payload itself remains byte-for-byte
 * hash-verified; this repository-controlled hook is explicit server behavior.
 *
 * Native FlyMind documents use core mxGraph shapes. Upstream nevertheless
 * parses another ~13 MB of stencil/importer compatibility code before the
 * embed init event. Keep those public bundles available on demand for mxgraph
 * or stencil documents, without taxing every ordinary open.
 */
export const FLYMIND_DRAWIO_POST_CONFIG_PATCH=String.raw`
// FlyMind lazy draw.io compatibility bundles (server-applied integration patch).
(function()
{
	if (typeof urlParams === 'undefined' || urlParams['embed'] !== '1' ||
		urlParams['fmCoreOnly'] !== '1' || window.App == null ||
		typeof window.App.loadScripts !== 'function')
	{
		return;
	}

	var loadScripts = window.App.loadScripts;
	var optionalScripts = ['js/shapes-14-6-5.min.js', 'js/stencils.min.js', 'js/extensions.min.js'];
	var lazyPromise = null;

	window.App.loadScripts = function(files, onLoad, onError)
	{
		var isStartupPreload = Array.isArray(files) && files.length === optionalScripts.length &&
			files.every(function(file, index) { return file === optionalScripts[index]; });

		if (!isStartupPreload)
		{
			return loadScripts.apply(this, arguments);
		}

		window.flyMindLoadDrawioExtensions = function()
		{
			if (lazyPromise == null)
			{
				lazyPromise = new Promise(function(resolve, reject)
				{
					loadScripts(optionalScripts, resolve, reject);
				});
			}

			return lazyPromise;
		};

		if (window.EditorUi != null && window.EditorUi.prototype != null &&
			typeof window.EditorUi.prototype.readGraphModelFromClipboard === 'function' &&
			!window.EditorUi.prototype.flyMindLazyCompatibilityClipboard)
		{
			var readGraphModelFromClipboard = window.EditorUi.prototype.readGraphModelFromClipboard;
			window.EditorUi.prototype.readGraphModelFromClipboard = function(callback)
			{
				return readGraphModelFromClipboard.call(this, function(xml)
				{
					var args = arguments;
					var needsCompatibility = typeof xml === 'string' &&
						/shape\s*=\s*(?:mxgraph\.|stencil\()/i.test(xml);
					if (!needsCompatibility)
					{
						callback.apply(this, args);
						return;
					}

					// Clipboard reads are already asynchronous. If the local bundle
					// cannot load, keep the original paste path rather than dropping data.
					window.flyMindLoadDrawioExtensions().then(function()
					{
						callback.apply(this, args);
					}.bind(this), function()
					{
						callback.apply(this, args);
					}.bind(this));
				});
			};
			window.EditorUi.prototype.flyMindLazyCompatibilityClipboard = true;
		}

		if (onLoad != null)
		{
			onLoad();
		}
	};
})();
`
